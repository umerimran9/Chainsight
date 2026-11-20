import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Download, Loader2 } from "lucide-react";
import { BybitSankey } from "@/components/app/BybitSankey";
import { downloadFile, PageHeader, Panel, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generateAmlReport, getAmlEvidence, scoreAml } from "@/lib/analysis.functions";
import { bybitQuery, type BybitEvidence, type BybitReport, type BybitScore, type BybitTransferQuery } from "@/lib/bybit";
import { toCsv } from "@/lib/csv";
import { shortAddr } from "@/lib/types";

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
      setError(parsed.error.issues[0]!.message);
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
        <label htmlFor="aml-transaction-hash" className="mb-2 block text-sm font-medium">Ethereum transaction hash</label>
        <form className="flex flex-wrap gap-3" onSubmit={submit}>
          <Input id="aml-transaction-hash" className="min-w-52 flex-1 font-mono" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="0x…" autoComplete="off" autoCapitalize="off" spellCheck={false} />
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
  const [selected, setSelected] = useState<BybitTransferQuery>(() => {
    const first = predictions.find((row) => row.pred_label === 1) ?? predictions[0];
    return { query, day: first.day, edge_id: first.edge_id };
  });
  return <>
    <Panel className="mb-6" title="GraphSAGE + Llama classifier predictions">
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr><th className="py-2">Transfer ID</th><th>Dataset day</th><th>Type</th><th>Verdict</th><th>Model score</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{predictions.map((row) => <tr key={`${row.day}:${row.edge_id}`} className="border-t border-border">
            <td className="py-2 font-mono">{row.edge_id}</td><td className="capitalize">{row.day}</td><td>{row.transaction_type.replaceAll("_", " ")}</td>
            <td><RiskBadge level={row.pred_label ? "high" : "none"}>{row.pred_label ? "Flagged for review" : "Not flagged"}</RiskBadge></td>
            <td className="font-mono">{(100 * row.prob_1).toPrecision(5)}%</td>
            <td className="text-right"><Button size="sm" variant="outline" aria-pressed={selected.day === row.day && selected.edge_id === row.edge_id} onClick={() => setSelected({ query, day: row.day, edge_id: row.edge_id })}>Inspect</Button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Scores are the classifier’s flagged-class output. Review the supporting evidence before drawing conclusions.</p>
    </Panel>
    <Investigation key={`${selected.day}:${selected.edge_id}`} transfer={selected} canReport={gemini_available} />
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
        {canReport && <Button onClick={generateReport} disabled={pending || !evidence}>Generate Gemini report</Button>}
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
  const seedAsset = evidence.rows.find((row) => row.relations.includes("seed"))?.asset;
  const [asset, setAsset] = useState(seedAsset ?? "");
  const [includeParallel, setIncludeParallel] = useState(false);
  const flows = includeParallel ? evidence.flows : evidence.focused_flows ?? evidence.flows;
  const flow = flows.find((candidate) => candidate.asset === asset) ?? flows[0];
  const allBands = evidence.flows.find((candidate) => candidate.asset === flow?.asset)?.links.length;
  return <Panel className="mb-6" title="Bybit transfer evidence" action={
    <Button size="sm" variant="outline" onClick={() => downloadEvidence(evidence.rows)}><Download />Export CSV</Button>
  }>
    <p className="mb-3 text-sm text-muted-foreground">{evidence.rows.length} transfer records · {evidence.missing_context} missing context files{evidence.truncated ? " · Evidence was truncated" : ""}</p>
    <h3 className="mb-2 font-medium">Fund-flow Sankey diagram</h3>
    {flow ? <>
      <div className="mb-3 flex flex-wrap gap-3">
        {evidence.focused_flows && <label className="flex flex-wrap items-center gap-2 text-sm">View
          <select className="max-w-full rounded border border-border bg-background p-1" value={includeParallel ? "all" : "seed"} onChange={(event) => setIncludeParallel(event.target.value === "all")}>
            <option value="seed">Seed, upstream, and downstream</option>
            <option value="all">All evidence, including parallel transfers</option>
          </select>
        </label>}
        <label className="flex flex-wrap items-center gap-2 text-sm">Asset
          <select className="max-w-full rounded border border-border bg-background p-1" value={flow.asset} onChange={(event) => setAsset(event.target.value)}>
            {flows.map((candidate) => <option key={candidate.asset}>{candidate.asset}</option>)}
          </select>
        </label>
      </div>
      {allBands && flow.links.length < allBands && <p className="mb-2 text-xs text-muted-foreground">Showing {flow.links.length} of {allBands} transfers for this asset. All collected records appear in the evidence table.</p>}
      <BybitSankey key={`${flow.asset}:${includeParallel}`} flow={flow} />
      <p className="mt-2 text-xs text-muted-foreground">Red shows the seed. Blue is upstream, green is downstream, and purple is parallel. Amber nodes have missing context.</p>
      {flow.mode === "events_for_cycles" && <p className="mt-1 text-xs text-muted-foreground">This view contains an address cycle. Each recorded transfer is displayed as its own band.</p>}
    </> : <p className="text-sm text-muted-foreground">This evidence contains no positive transfer amounts to chart.</p>}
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
