import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Download, Loader2 } from "lucide-react";
import { FlowGraph } from "@/components/app/FlowGraph";
import { downloadFile, PageHeader, Panel, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generateAmlReport, getAmlEvidence, scoreAml } from "@/lib/analysis.functions";
import { bybitQuery, type BybitEvidence, type BybitReport, type BybitScore, type BybitTransferQuery } from "@/lib/bybit";
import { toCsv } from "@/lib/csv";
import { shortAddr, type FlowEdge, type FlowNode } from "@/lib/types";

export const Route = createFileRoute("/aml")({
  head: () => ({ meta: [
    { title: "Bybit AML Investigation — Chainsight" },
    { name: "description", content: "Look up a Bybit transaction and investigate its model prediction and transfer evidence." },
  ] }),
  component: AmlPage,
});

function AmlPage() {
  const score = useServerFn(scoreAml);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<(BybitScore & { query: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = bybitQuery.safeParse({ query });
    setResult(null);
    if (!parsed.success) {
      setError("Enter a full Ethereum transaction hash or a Bybit transfer ID.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      const response = await score({ data: parsed.data });
      setError(response.error);
      if (response.result) setResult({ ...response.result, query: parsed.data.query });
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 3" title="Bybit AML investigation" description="Run the trained Bybit classifier and inspect the transfer evidence behind your investigation." />
      <Panel className="mb-6">
        <form className="flex flex-wrap gap-3" onSubmit={submit}>
          <Input aria-label="Ethereum transaction hash or Bybit transfer ID" className="min-w-52 flex-1 font-mono" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Transaction hash or Bybit transfer ID" />
          <Button type="submit" disabled={pending || !query.trim()}>{pending && <Loader2 className="animate-spin" />}{pending ? "Running classifier…" : "Analyze transaction"}</Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">Coverage is limited to configured Bybit test transfers with prepared GraphSAGE and Llama features.</p>
        {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      </Panel>
      {result && <Predictions key={result.query} {...result} />}
    </div>
  );
}

function Predictions({ query, predictions, gemini_available }: BybitScore & { query: string }) {
  const [selected, setSelected] = useState<BybitTransferQuery | null>(null);
  return <>
    <Panel className="mb-6" title="GraphSAGE + Llama classifier predictions">
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr><th className="py-2">Transfer ID</th><th>Dataset day</th><th>Type</th><th>Verdict</th><th>Model score</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{predictions.map((row) => <tr key={`${row.day}:${row.edge_id}`} className="border-t border-border">
            <td className="py-2 font-mono">{row.edge_id}</td><td className="capitalize">{row.day}</td><td>{row.transaction_type.replaceAll("_", " ")}</td>
            <td><RiskBadge level={row.pred_label ? "high" : "none"}>{row.pred_label ? "Flagged for review" : "Not flagged"}</RiskBadge></td>
            <td className="font-mono">{(100 * row.prob_1).toPrecision(5)}%</td>
            <td className="text-right"><Button size="sm" variant="outline" onClick={() => setSelected({ query, day: row.day, edge_id: row.edge_id })}>Inspect</Button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Scores are the classifier’s flagged-class output. Review the supporting evidence before drawing conclusions.</p>
    </Panel>
    {selected && <Investigation key={`${selected.day}:${selected.edge_id}`} transfer={selected} canReport={gemini_available} />}
  </>;
}

function Investigation({ transfer, canReport }: { transfer: BybitTransferQuery; canReport: boolean }) {
  const fetchEvidence = useServerFn(getAmlEvidence);
  const fetchReport = useServerFn(generateAmlReport);
  const [report, setReport] = useState<BybitReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const investigation = useQuery({
    queryKey: ["bybit-evidence", transfer.query, transfer.day, transfer.edge_id],
    queryFn: () => fetchEvidence({ data: transfer }),
    retry: false,
  });
  const evidence = investigation.data?.result;
  const evidenceError = investigation.data?.error ?? (investigation.isError ? "Could not load evidence from Chainsight." : null);

  async function generateReport() {
    setError(null);
    setPending(true);
    try {
      const response = await fetchReport({ data: transfer });
      setError(response.error);
      if (response.result) setReport(response.result);
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <>
    <Panel className="mb-6" title={`Transfer ${transfer.edge_id}`}>
      <div className="flex flex-wrap gap-3">
        {evidenceError && <Button variant="outline" onClick={() => investigation.refetch()} disabled={investigation.isFetching}>Retry evidence lookup</Button>}
        {evidence && <Button onClick={generateReport} disabled={pending || !canReport}>Generate Gemini report</Button>}
      </div>
      {(pending || investigation.isFetching) && <p className="mt-2 text-sm text-muted-foreground" role="status">{pending ? "Generating report…" : "Loading evidence…"}</p>}
      {evidence && !canReport && <p className="mt-2 text-xs text-muted-foreground">Gemini reporting becomes available when a key and model are configured on the Bybit service.</p>}
      {(evidenceError || error) && <p className="mt-2 text-sm text-destructive" role="alert">{evidenceError || error}</p>}
    </Panel>
    {report && <GeminiReport report={report} />}
    {evidence && <EvidencePanel evidence={evidence} />}
  </>;
}

function GeminiReport({ report }: { report: BybitReport }) {
  const { summary, observations, potential_red_flags, limitations, recommended_review } = report.analysis;
  return <Panel className="mb-6" title="Gemini investigation report">
    <p className="mb-3 text-xs text-muted-foreground">{report.model}</p>
    {[summary, ...observations, ...potential_red_flags].map((finding, index) => <div className="mb-4" key={index}>
      <h3 className="font-medium">{finding.title}</h3>
      <p className="text-sm text-muted-foreground">{finding.description}</p>
      <div className="flex flex-wrap gap-2 text-xs">{[...new Set(finding.evidence_ids)].map((id) => <a key={id} className="text-primary underline" href={`#${id}`}>{id}</a>)}</div>
    </div>)}
    <h3 className="font-medium">Review actions</h3>
    <ul className="list-inside list-disc text-sm text-muted-foreground">{recommended_review.map((item, index) => <li key={index}>{item}</li>)}</ul>
    <h3 className="mt-3 font-medium">Report limitations</h3>
    <ul className="list-inside list-disc text-sm text-muted-foreground">{limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>
  </Panel>;
}

function downloadEvidence(rows: BybitEvidence["rows"]) {
  const csv = toCsv(rows.map(({ relations, ...row }) => {
    const cells: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(row)) {
      cells[key] = typeof value === "string" && /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    }
    return { ...cells, relations: relations.join(", ") };
  }));
  downloadFile("bybit-evidence.csv", csv);
}

function EvidencePanel({ evidence }: { evidence: BybitEvidence }) {
  const assets = [...new Set(evidence.rows.map((row) => row.asset))];
  const [asset, setAsset] = useState(assets[0] ?? "");
  const [selected, setSelected] = useState<string | null>(null);
  const root = evidence.rows.find((row) => row.relations.includes("seed"))?.from ?? "";
  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];
  function node(id: string, depth: number) {
    if (!nodes.has(id)) nodes.set(id, { id, depth: id === root ? 0 : depth, inValue: 0, outValue: 0 });
    return nodes.get(id)!;
  }
  for (const row of evidence.rows) {
    const value = Number(row.amount);
    if (row.asset !== asset || !row.from || !row.to || !Number.isFinite(value) || value <= 0) continue;
    const depth = row.relations.includes("upstream") ? -row.depth : row.depth;
    node(row.from, depth).outValue += value;
    node(row.to, depth + 1).inValue += value;
    edges.push({ id: row.id, from: row.from, to: row.to, value, amount: row.amount });
  }
  return <Panel className="mb-6" title="Bybit transfer evidence" action={
    <Button size="sm" variant="outline" onClick={() => downloadEvidence(evidence.rows)}><Download />Export CSV</Button>
  }>
    <p className="mb-3 text-sm text-muted-foreground">{evidence.rows.length} transfer records · {evidence.missing_context} missing context files{evidence.truncated ? " · Evidence was truncated" : ""}</p>
    <label className="mb-3 flex items-center gap-2 text-sm">Graph asset
      <select className="rounded border border-border bg-background p-1" value={asset} onChange={(event) => { setAsset(event.target.value); setSelected(null); }}>
        {assets.map((item) => <option key={item}>{item}</option>)}
      </select>
    </label>
    {edges.length > 0 && <FlowGraph nodes={[...nodes.values()]} edges={edges} symbol={asset} root={root} selected={selected} onSelect={(id) => setSelected(selected === id ? null : id)} />}
    {selected && <p className="mt-2 break-all font-mono text-xs">{selected}</p>}
    <div className="my-4 overflow-auto"><table className="w-full text-left text-xs">
      <thead className="text-muted-foreground"><tr><th>Evidence</th><th>From</th><th>To</th><th>Amount</th><th>Asset</th><th>Relation</th></tr></thead>
      <tbody>{evidence.rows.map((row) => <tr key={row.id} id={row.id} className="border-t border-border target:bg-muted">
        <td className="py-2 font-mono"><a className="text-primary underline" href={`https://etherscan.io/tx/${row.hash}`} target="_blank" rel="noreferrer">{row.id}</a></td>
        <td title={row.from}>{shortAddr(row.from)}</td><td title={row.to}>{shortAddr(row.to)}</td><td>{row.amount}</td><td>{row.asset}</td><td>{row.relations.join(", ")}</td>
      </tr>)}</tbody>
    </table></div>
    <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Evidence limits</summary>
      <ul className="mt-2 list-inside list-disc">{evidence.limitations.map((limit) => <li key={limit}>{limit}</li>)}</ul>
    </details>
  </Panel>;
}
