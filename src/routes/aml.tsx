import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Loader2 } from "lucide-react";
import { traceFunds } from "@/lib/analysis.functions";
import { toCsv } from "@/lib/csv";
import { shortAddr, type AmlReport, type AmlTrace, type FlowEdge } from "@/lib/types";
import { FlowGraph } from "@/components/app/FlowGraph";
import { PageHeader, Panel, RiskBadge, ScoreDial, Stat, downloadFile, riskColor } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/aml")({
  head: () => ({
    meta: [
      { title: "Anti-Money Laundering Detection — Chainsight" },
      { name: "description", content: "Trace Ethereum fund flows from a transaction hash or address and detect laundering patterns." },
      { property: "og:title", content: "Anti-Money Laundering Detection — Chainsight" },
      { property: "og:description", content: "Fund-flow tracing and laundering pattern detection for Ethereum." },
    ],
  }),
  component: AmlPage,
});

const tt = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 } };

function AmlPage() {
  const trace = useServerFn(traceFunds);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AmlTrace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setLoading(true);
    setResult(null);
    setError(null);
    try {
      const response = await trace({ data: { query: q } });
      setError(response.error);
      setResult(response.trace);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to trace funds.");
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 3" title="Anti-money laundering detection" description="Check an Ethereum mainnet transaction hash or wallet address for risk indicators using current Etherscan data." />
      <Panel className="mb-6">
        <form className="flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <Input aria-label="Ethereum transaction hash or wallet address" maxLength={66} className="min-w-72 flex-1 font-mono" placeholder="0x… transaction hash or address" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" disabled={loading || !q.trim()}>{loading && <Loader2 className="h-4 w-4 animate-spin" />}{loading ? "Tracing funds…" : "Trace & analyse"}</Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">Checks confirmed direct ETH and ERC-20 transfers across up to three hops. Each expansion looks up to 50,000 blocks ahead. Internal ETH and NFT activity are outside this trace.</p>
        {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      </Panel>
      {result && <>
        {result.issues.length > 0 && <Panel className="mb-6" title="Trace coverage">
          <ul className="space-y-1 break-words text-sm text-muted-foreground">{result.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
        </Panel>}
        {result.report ? <AmlResult key={result.query} report={result.report} query={result.query} /> : <Panel>
          <p className="text-sm text-muted-foreground" role="status">{result.seedStatus === "pending" ? "This transaction is pending. Check again after it is confirmed." :
            result.seedStatus === "reverted" ? "This transaction reverted. No successful transfers were recorded for it." :
            result.seedStatus === "unverified" ? "The transaction was found, but its execution status could not be verified." :
            "No confirmed, supported transfers were found in the available trace."}</p>
        </Panel>}
      </>}
    </div>
  );
}

function assetLabels(edges: FlowEdge[]) {
  const labels = new Map<string, string>();
  for (const edge of edges) {
    if (!labels.has(edge.asset) || edge.symbol !== "ERC-20") labels.set(edge.asset, edge.symbol);
  }
  return labels;
}

function downloadTransfers(edges: FlowEdge[], symbol: string) {
  const csvSymbol = /^[=+\-@]/.test(symbol) ? `'${symbol}` : symbol;
  const rows = edges.map(({ id, hash, from, to, amount, asset, blockNumber, transactionIndex, timeStamp }) => ({
    id, hash, from, to, amount, asset, symbol: csvSymbol, blockNumber, transactionIndex, timeStamp,
  }));
  downloadFile("fund-flow.csv", toCsv(rows));
}

function AmlResult({ report, query }: { report: AmlReport; query: string }) {
  const [sel, setSel] = useState<string | null>(null);
  const assets = useMemo(() => assetLabels(report.edges), [report.edges]);
  const [asset, setAsset] = useState(report.edges[0]!.asset);
  const symbol = assets.get(asset) ?? "ERC-20";
  const edges = useMemo(() => report.edges.filter((edge) => edge.asset === asset), [report.edges, asset]);
  const nodes = useMemo(() => {
    const byAddress = new Map(report.nodes.map((node) => [node.id, { ...node, inValue: 0, outValue: 0 }]));
    const included = new Set<string>();
    for (const edge of edges) {
      included.add(edge.from);
      included.add(edge.to);
      byAddress.get(edge.from)!.outValue += edge.value;
      byAddress.get(edge.to)!.inValue += edge.value;
    }
    return [...included].map((id) => byAddress.get(id)!);
  }, [edges, report.nodes]);
  const node = nodes.find((n) => n.id === sel);
  const total = edges.reduce((s, e) => s + e.value, 0);
  const quantity = (value: number) => value.toLocaleString("en-US", { maximumSignificantDigits: 8 });
  const timeline = useMemo(() => {
    const m = new Map<string, number>();
    edges.filter((e) => e.timeStamp).sort((a, b) => a.timeStamp - b.timeStamp).forEach((e) => { const d = new Date(e.timeStamp * 1000).toISOString().slice(0, 10); m.set(d, (m.get(d) ?? 0) + e.value); });
    return [...m.entries()].map(([date, value]) => ({ date, value }));
  }, [edges]);
  const top = [...nodes].sort((a, b) => b.inValue - a.inValue).slice(0, 8).map((n) => ({ id: shortAddr(n.id), received: n.inValue, sent: n.outValue }));

  return (
    <>
      <Panel className="mb-6">
        <p className="text-sm text-muted-foreground">{report.source === "model" ? "Score from the connected model service." : "Rule-based score from observed Etherscan activity."} Activity near a seed may involve unrelated funds. A risk indicator warrants review.</p>
        {report.note && <p className="mt-2 text-sm text-muted-foreground">{report.note}</p>}
        <label className="mt-3 flex items-center gap-3 text-sm">Asset view
          <select className="rounded border border-border bg-background px-2 py-1" value={asset} onChange={(e) => { setAsset(e.target.value); setSel(null); }}>
            {[...assets].map(([id, label]) => <option key={id} value={id}>{id === "ETH" ? label : `${label} (${shortAddr(id)})`}</option>)}
          </select>
        </label>
      </Panel>
      <div className="mb-6 grid gap-4 md:grid-cols-[auto_1fr]">
        <Panel><ScoreDial score={report.score} level={report.level} label="AML indicators" /></Panel>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Addresses" value={nodes.length} />
          <Stat label="Transfers" value={edges.length} />
          <Stat label="Transfer volume" value={quantity(total)} hint={symbol} />
          <Stat label="Trace origin" value={shortAddr(query)} hint={query.length === 66 ? "Seed transaction" : "Wallet"} />
        </div>
      </div>
      <Panel className="mb-6" title="Observed transfer flow" action={<span className="text-xs text-muted-foreground">Click an address to focus · width by {symbol} amount</span>}>
        <FlowGraph nodes={nodes} edges={edges} symbol={symbol} root={report.root} selected={sel} onSelect={(id) => setSel(sel === id ? null : id)} />
      </Panel>
      <div className="mb-6 grid gap-5 lg:grid-cols-3">
        <Panel title={report.patternSource === "model" ? "Model indicators" : "Rule-based indicators"}>
          {report.patterns.length ? <div className="space-y-3">{report.patterns.map((p) => (
            <div key={p.name}><div className="flex items-center justify-between text-sm"><span className="font-medium text-foreground">{p.name}</span><span className="font-mono text-xs text-muted-foreground">+{p.score}</span></div>
              <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${Math.min(100, p.score * 2.2)}%`, background: riskColor(p.score >= 30 ? "high" : p.score >= 12 ? "medium" : "low") }} /></div>
              <p className="mt-1 text-xs text-muted-foreground">{p.detail}</p></div>))}</div>
            : <p className="text-xs text-muted-foreground">No indicators matched the sampled activity.</p>}
        </Panel>
        <Panel title="Value over time">
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={timeline}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} /><YAxis tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} width={36} /><Tooltip {...tt} /><Area dataKey="value" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.15} /></AreaChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Top addresses by value">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={top} layout="vertical"><XAxis type="number" hide /><YAxis type="category" dataKey="id" width={84} tick={{ fontSize: 10, fill: "var(--muted-foreground)", fontFamily: "var(--font-mono)" }} /><Tooltip {...tt} cursor={{ fill: "var(--muted)" }} /><Bar dataKey="received" stackId="a" fill="var(--chart-1)" /><Bar dataKey="sent" stackId="a" fill="var(--chart-3)" radius={[0, 3, 3, 0]} /></BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Panel className="lg:col-span-2" title="Address details">
          {node ? (
            <div className="space-y-2 text-sm">
              <a href={`https://etherscan.io/address/${node.id}`} target="_blank" rel="noreferrer" className="block break-all font-mono text-xs underline decoration-border underline-offset-2">{node.id}</a>
              <div className="flex gap-2">{node.id === report.root && <RiskBadge level="none">origin</RiskBadge>}{node.tags.map((t) => <RiskBadge key={t} level="high">{t}</RiskBadge>)}</div>
              <div className="grid grid-cols-2 gap-3 pt-2"><Stat label="Received" value={quantity(node.inValue)} hint={symbol} /><Stat label="Sent" value={quantity(node.outValue)} hint={symbol} /></div>
            </div>
          ) : <p className="text-sm text-muted-foreground">Select an address in the flow graph.</p>}
        </Panel>
        <Panel className="lg:col-span-3" title="Transfers" action={<Button size="sm" variant="outline" onClick={() => downloadTransfers(edges, symbol)}><Download className="h-3.5 w-3.5" />Export</Button>}>
          <div className="max-h-80 overflow-auto"><table className="w-full text-xs">
            <thead className="sticky top-0 bg-card text-left text-muted-foreground"><tr className="border-b border-border"><th className="py-2 font-medium">Hash</th><th className="font-medium">From</th><th className="font-medium">To</th><th className="text-right font-medium">{symbol}</th></tr></thead>
            <tbody className="font-mono">{edges.map((e) => (
              <tr key={e.id} className="border-b border-border/60"><td className="py-1.5"><a href={`https://etherscan.io/tx/${e.hash}`} target="_blank" rel="noreferrer" className="hover:underline">{shortAddr(e.hash)}</a></td>
                <td><button onClick={() => setSel(e.from)} className="hover:underline">{shortAddr(e.from)}</button></td><td><button onClick={() => setSel(e.to)} className="hover:underline">{shortAddr(e.to)}</button></td><td className="text-right">{e.amount}</td></tr>))}</tbody>
          </table></div>
        </Panel>
      </div>
    </>
  );
}
