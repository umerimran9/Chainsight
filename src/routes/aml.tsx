import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Download, ExternalLink, Loader2 } from "lucide-react";
import { BybitSankey } from "@/components/app/BybitSankey";
import { DirectionalFlowGraph, TransferTimeline, TransferTree } from "@/components/app/BybitFlowViews";
import { downloadFile, PageHeader, Panel, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { generateAmlReport, getAmlEvidence, scoreAml } from "@/lib/analysis.functions";
import { bybitQuery, type BybitEvidence, type BybitReport, type BybitScore, type BybitTransferQuery } from "@/lib/bybit";
import { toCsv } from "@/lib/csv";
import { focusSankey, transferTime } from "@/lib/bybit-flow";
import { useModuleState } from "@/lib/module-state";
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
  const [query, setQuery] = useModuleState("aml.query", "");
  const [result, setResult] = useModuleState<(BybitScore & { query: string }) | null>("aml.result", null);
  const [error, setError] = useModuleState<string | null>("aml.error", null);
  const [pending, setPending] = useModuleState("aml.pending", false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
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
  const [savedSelection, setSelected] = useModuleState<BybitTransferQuery | null>("aml.selected:" + query, null);
  const match = predictions.find((row) => row.day === savedSelection?.day && row.edge_id === savedSelection.edge_id);
  const first = match ?? predictions.find((row) => row.pred_label === 1) ?? predictions[0];
  const selected = { query, day: first.day, edge_id: first.edge_id };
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
  const caseKey = ["aml.case", transfer.query, transfer.day, transfer.edge_id].join(":");
  const [report, setReport] = useModuleState<BybitReport | null>(caseKey + ":report", null);
  const [error, setError] = useModuleState<string | null>(caseKey + ":error", null);
  const [pending, setPending] = useModuleState(caseKey + ":pending", false);
  const investigation = useQuery({
    queryKey: ["bybit-evidence", "asset-movement", transfer.query, transfer.day, transfer.edge_id],
    queryFn: () => fetchEvidence({ data: transfer }),
    staleTime: (query) => query.state.data?.result ? Infinity : 0,
    gcTime: Infinity,
    retry: false,
  });
  const evidence = investigation.data?.result;
  const evidenceError = investigation.data?.error ?? (investigation.isError ? "Could not load evidence from Chainsight." : null);

  async function generateReport() {
    if (pending) return;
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
    {evidence && <EvidencePanel evidence={evidence} caseKey={caseKey} />}
  </>;
}

function GeminiReport({ report }: { report: BybitReport }) {
  const { summary, observations, potential_red_flags, recommended_review } = report.analysis;
  return <Panel className="mb-6" title="Gemini investigation report">
    <p className="mb-3 text-xs text-muted-foreground">{report.model}</p>
    {[summary, ...observations, ...potential_red_flags].map((finding, index) => <div className="mb-4" key={index}>
      <h3 className="font-medium">{finding.title}</h3>
      <p className="text-sm text-muted-foreground">{finding.description}</p>
      <div className="flex flex-wrap gap-2 text-xs">{[...new Set(finding.evidence_ids)].map((id) => <a key={id} className="text-primary underline" href={`#${id}`}>{id}</a>)}</div>
    </div>)}
    <h3 className="font-medium">Review actions</h3>
    <ul className="list-inside list-disc text-sm text-muted-foreground">{recommended_review.map((item, index) => <li key={index}>{item}</li>)}</ul>
  </Panel>;
}

function downloadEvidence(rows: BybitEvidence["rows"]) {
  const cells = rows.map(({ relations, bridge_destination, swap_counterpart, chain, asset_symbol, ...row }) => {
    const fields = {
      ...row, relations: relations.join(", "), chain: chain ?? "Ethereum", asset_symbol: asset_symbol ?? "",
      bridge_chain: bridge_destination?.chain ?? "", bridge_asset: bridge_destination?.asset ?? "",
      bridge_recipient: bridge_destination?.recipient ?? "", swap_asset: swap_counterpart?.asset ?? "",
      swap_amount: swap_counterpart?.amount ?? "", swap_contract: swap_counterpart?.contract ?? "",
    };
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [
      key, typeof value === "string" && /^\s*[=+\-@\t\r]/.test(value) ? "'" + value : value,
    ]));
  });
  downloadFile("bybit-evidence.csv", toCsv(cells));
}

function EvidencePanel({ evidence, caseKey }: { evidence: BybitEvidence; caseKey: string }) {
  const seed = evidence.rows.find((row) => row.relations.includes("seed"));
  const assets = useMemo(() => [...new Set(evidence.rows.map((row) => row.asset))].sort(), [evidence.rows]);
  const [asset, setAsset] = useModuleState(caseKey + ":asset", seed?.asset ?? assets[0] ?? "");
  const [view, setView] = useModuleState(caseKey + ":evidence-view", "graph");
  const [selectedId, setSelectedId] = useModuleState<string | null>(caseKey + ":selected-evidence", seed?.id ?? null);
  const [centerId, setCenterId] = useModuleState<string | null>(caseKey + ":flow-center", null);
  const [showAllSankey, setShowAllSankey] = useModuleState(caseKey + ":sankey-show-all", false);
  const [sankeyReset, setSankeyReset] = useState(0);
  const activeAsset = assets.includes(asset) ? asset : assets[0] ?? "";
  const rows = useMemo(() => evidence.rows.filter((row) => row.asset === activeAsset), [evidence.rows, activeAsset]);
  const selected = evidence.rows.find((row) => row.id === selectedId);
  const anchor = rows.find((row) => row.id === centerId) ?? (seed?.asset === activeAsset ? seed : undefined) ?? rows[0];
  const allFlow = evidence.flows.find((candidate) => candidate.asset === activeAsset);
  const focusedFlow = useMemo(() => allFlow && seed?.asset === activeAsset ? focusSankey(allFlow, rows, seed) : null, [activeAsset, allFlow, rows, seed]);
  const usingFullSankey = showAllSankey || !focusedFlow;
  const flow = usingFullSankey ? allFlow : focusedFlow;
  const canResetSankey = seed && evidence.flows.some((candidate) => candidate.links.some((link) => link.id === seed.id));
  const viewKey = caseKey + ":asset:" + activeAsset;

  function selectTransfer(id: string | null) {
    if (id === null) {
      setSelectedId(null);
      return;
    }
    const match = evidence.rows.find((row) => row.id === id);
    if (!match) return;
    setSelectedId(match.id);
    if (match.asset !== activeAsset) setAsset(match.asset);
  }

  function resetSankey() {
    if (!seed) return;
    setShowAllSankey(false);
    selectTransfer(seed.id);
    setSankeyReset((previous) => previous + 1);
  }

  const viewProps = { rows, selectedId, onSelect: selectTransfer, viewKey };

  return (
    <Panel className="mb-6" title="Bybit transfer evidence" action={
      <Button size="sm" variant="outline" onClick={() => downloadEvidence(evidence.rows)}><Download />Export CSV</Button>
    }>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {evidence.rows.length} transfer records. {evidence.missing_context} missing context files.{evidence.truncated && " Evidence was truncated."}
        </p>
        {assets.length > 0 && <label className="flex max-w-full items-center gap-2 text-sm">Asset
          <select className="max-w-full rounded border border-border bg-background p-1" value={activeAsset} onChange={(event) => {
            setAsset(event.target.value);
            if (selected?.asset !== event.target.value) setSelectedId(null);
          }}>
            {assets.map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>}
      </div>
      <Tabs value={view === "matrix" ? "graph" : view} onValueChange={setView}>
        <TabsList className="mb-3 h-auto flex-wrap justify-start">
          <TabsTrigger value="graph">Flow graph</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="tree">Transfer tree</TabsTrigger>
          <TabsTrigger value="sankey">Sankey</TabsTrigger>
        </TabsList>
        <TabsContent value="graph">
          {anchor && <DirectionalFlowGraph {...viewProps} anchor={anchor} viewKey={viewKey + ":" + anchor.id} />}
        </TabsContent>
        <TabsContent value="timeline"><TransferTimeline {...viewProps} /></TabsContent>
        <TabsContent value="tree">
          {anchor && <TransferTree {...viewProps} anchor={anchor} />}
        </TabsContent>
        <TabsContent value="sankey">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {usingFullSankey
                ? "Showing all " + (allFlow?.links.length ?? 0) + " chartable transfers for this asset."
                : "Showing " + focusedFlow?.links.length + " of " + allFlow?.links.length + " transfers around " + seed?.id + "."}
              {focusedFlow && seed && <span className="ml-2 font-medium text-foreground">{seed.amount} {seed.asset}</span>}
            </p>
            <div className="flex flex-wrap gap-2">
              {focusedFlow && <Button size="sm" variant="outline" onClick={() => setShowAllSankey(!usingFullSankey)}>
                {usingFullSankey ? "Focus on transaction" : "Show all transfers"}
              </Button>}
              {canResetSankey && <Button size="sm" variant="outline" onClick={resetSankey}>Reset to transaction</Button>}
            </div>
          </div>
          {flow ? <>
            <BybitSankey key={viewKey + ":" + usingFullSankey + ":" + sankeyReset} flow={flow} rows={rows}
              seedId={seed?.id} selectedId={selectedId} onSelectTransfer={selectTransfer} />
            <p className="mt-2 text-xs text-muted-foreground">Red shows the seed. Blue is upstream, green is downstream, and purple is parallel. Amber nodes have missing context.</p>
            {usingFullSankey && flow.mode === "events_for_cycles" && <p className="mt-1 text-xs text-muted-foreground">This view contains an address cycle. Each recorded transfer is displayed as its own band.</p>}
          </> : <p className="text-sm text-muted-foreground">No positive transfer amounts to chart for this asset.</p>}
        </TabsContent>
      </Tabs>

      {selected && <section aria-label="Selected evidence transfer" className="my-4 rounded-md border border-border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Selected transfer {selected.id}</h4>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={anchor?.id === selected.id} onClick={() => setCenterId(selected.id)}>Center graph and tree here</Button>
            {centerId && seed && <Button size="sm" variant="outline" onClick={() => {
              setCenterId(null);
              selectTransfer(seed.id);
            }}>Center on seed</Button>}
            <Button size="sm" variant="outline" asChild>
              <a href={"#" + selected.id}>Show in evidence table</a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={"https://etherscan.io/tx/" + selected.hash} target="_blank" rel="noreferrer">Open in Etherscan</a>
            </Button>
          </div>
        </div>
        <dl className="mt-3 grid gap-3 md:grid-cols-2">
          <div><dt className="text-muted-foreground">From</dt><dd className="break-all font-mono text-xs">{selected.from}</dd></div>
          <div><dt className="text-muted-foreground">To</dt><dd className="break-all font-mono text-xs">{selected.to}</dd></div>
          <div><dt className="text-muted-foreground">Amount</dt><dd>{selected.amount} {selected.asset}</dd></div>
          <div><dt className="text-muted-foreground">Time</dt><dd>{transferTime(selected.timestamp)}</dd></div>
          <div><dt className="text-muted-foreground">Recorded relation</dt><dd className="capitalize">{selected.relations.join(", ")}</dd></div>
        </dl>
      </section>}

      <div role="region" aria-label="Transaction evidence" tabIndex={0}
        className="my-4 max-h-[min(28rem,65vh)] overflow-auto scroll-pt-8 rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <table className="w-full min-w-[36rem] text-left text-xs">
          <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
            <tr className="border-b border-border"><th scope="col" className="py-2">Evidence</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Amount</th><th scope="col">Asset</th><th scope="col">Relation</th></tr>
          </thead>
          <tbody>{evidence.rows.map((row) => <tr key={row.id} id={row.id} data-selected={selected?.id === row.id}
            className="border-t border-border target:bg-muted data-[selected=true]:bg-muted">
            <td className="py-2 font-mono">
              <div className="flex items-center gap-2">
                <button type="button" aria-label={"Select evidence " + row.id} aria-pressed={selected?.id === row.id}
                  className="text-primary underline-offset-4 hover:underline aria-pressed:font-semibold" onClick={() => selectTransfer(row.id)}>{row.id}</button>
                <a className="text-muted-foreground hover:text-primary" aria-label={"Open " + row.id + " on Etherscan"}
                  href={"https://etherscan.io/tx/" + row.hash} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" /></a>
              </div>
            </td>
            <td title={row.from}>{shortAddr(row.from)}</td><td title={row.to}>{shortAddr(row.to)}</td><td>{row.amount}</td><td>{row.asset}</td><td>{row.relations.join(", ")}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>
  );
}
