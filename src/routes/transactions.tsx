import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { scoreAddress, scoreTransactions } from "@/lib/analysis.functions";
import { csvToTxs, SAMPLE_CSV, toCsv } from "@/lib/csv";
import { shortAddr, type ScoreResponse, type ScoredTx, type Tx } from "@/lib/types";
import { PageHeader, Panel, RiskBadge, ScoreDial, SourceNote, Stat, downloadFile, riskColor } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const Route = createFileRoute("/transactions")({
  head: () => ({
    meta: [
      { title: "Suspicious Transaction Detection — Chainsight" },
      { name: "description", content: "Score Ethereum transactions for risk from Etherscan, CSV uploads or manual entry, with explanations." },
      { property: "og:title", content: "Suspicious Transaction Detection — Chainsight" },
      { property: "og:description", content: "Risk-score Ethereum transactions with explainable results." },
    ],
  }),
  component: TransactionsPage,
});

const tt = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 } };

function TransactionsPage() {
  const byAddress = useServerFn(scoreAddress);
  const byList = useServerFn(scoreTransactions);
  const [loading, setLoading] = useState(false);
  const [resp, setResp] = useState<ScoreResponse | null>(null);
  const [address, setAddress] = useState("");
  const [limit, setLimit] = useState("50");
  const [csvText, setCsvText] = useState("");
  const [manual, setManual] = useState({ from: "", to: "", value: "", gasPrice: "", input: "" });

  const run = async (fn: () => Promise<ScoreResponse & { error?: string | null }>) => {
    setLoading(true);
    try {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else if (!r.results.length) toast.message("No transactions to score");
      setResp(r);
    } catch (e) { toast.error((e as Error).message); } finally { setLoading(false); }
  };
  const scoreList = (txs: Tx[]) => run(() => byList({ data: { transactions: txs } }));

  const onFile = async (f?: File) => { if (!f) return; const t = await f.text(); setCsvText(t); try { scoreList(csvToTxs(t)); } catch (e) { toast.error((e as Error).message); } };

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 1" title="Suspicious transaction detection" description="Score Ethereum transactions for risk. Every score comes with the factors behind it." />
      <Panel className="mb-6">
        <Tabs defaultValue="etherscan">
          <TabsList>
            <TabsTrigger value="etherscan">Etherscan address</TabsTrigger>
            <TabsTrigger value="csv">CSV upload</TabsTrigger>
            <TabsTrigger value="manual">Manual entry</TabsTrigger>
          </TabsList>
          <TabsContent value="etherscan" className="pt-4">
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); run(() => byAddress({ data: { address, limit: Number(limit) } })); }}>
              <div className="min-w-72 flex-1"><Label htmlFor="addr">Wallet or contract address</Label><Input id="addr" className="mt-1.5 font-mono" placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value)} /></div>
              <div className="w-36"><Label>Latest</Label>
                <Select value={limit} onValueChange={setLimit}><SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>{["25", "50", "100", "200"].map((v) => <SelectItem key={v} value={v}>{v} txs</SelectItem>)}</SelectContent></Select>
              </div>
              <Button type="submit" disabled={loading || !address}>{loading && <Loader2 className="h-4 w-4 animate-spin" />}Fetch & score</Button>
            </form>
          </TabsContent>
          <TabsContent value="csv" className="space-y-3 pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" asChild><label className="cursor-pointer"><Upload className="h-4 w-4" />Upload CSV<input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} /></label></Button>
              <Button variant="ghost" onClick={() => downloadFile("sample-transactions.csv", SAMPLE_CSV)}><Download className="h-4 w-4" />Sample template</Button>
              <span className="text-xs text-muted-foreground">Columns: hash, from, to, value (ETH), gasPrice (gwei), gasUsed, timeStamp, isError, input</span>
            </div>
            <Textarea rows={6} className="font-mono text-xs" placeholder="…or paste CSV text here" value={csvText} onChange={(e) => setCsvText(e.target.value)} />
            <Button disabled={loading || !csvText.trim()} onClick={() => { try { scoreList(csvToTxs(csvText)); } catch (e) { toast.error((e as Error).message); } }}>{loading && <Loader2 className="h-4 w-4 animate-spin" />}Score CSV</Button>
          </TabsContent>
          <TabsContent value="manual" className="pt-4">
            <div className="grid gap-3 md:grid-cols-2">
              {(["from", "to", "value", "gasPrice"] as const).map((k) => (
                <div key={k}><Label className="capitalize">{k === "value" ? "Value (ETH)" : k === "gasPrice" ? "Gas price (gwei)" : k}</Label>
                  <Input className="mt-1.5 font-mono" value={manual[k]} onChange={(e) => setManual({ ...manual, [k]: e.target.value })} placeholder={k === "from" || k === "to" ? "0x…" : "0"} /></div>
              ))}
              <div className="md:col-span-2"><Label>Input data (optional)</Label><Input className="mt-1.5 font-mono" value={manual.input} onChange={(e) => setManual({ ...manual, input: e.target.value })} placeholder="0x" /></div>
            </div>
            <Button className="mt-4" disabled={loading || !manual.from} onClick={() => scoreList([{ hash: `manual-${Date.now()}`, from: manual.from.toLowerCase(), to: manual.to.toLowerCase(), value: Number(manual.value) || 0, gasPrice: Number(manual.gasPrice) || 0, gasUsed: 21000, timeStamp: Math.floor(Date.now() / 1000), isError: false, input: manual.input || "0x" }])}>
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}Score transaction</Button>
          </TabsContent>
        </Tabs>
      </Panel>
      {resp && resp.results.length > 0 && <Results resp={resp} />}
    </div>
  );
}

function Results({ resp }: { resp: ScoreResponse }) {
  const rows = resp.results;
  const [sel, setSel] = useState<ScoredTx | undefined>(() => [...rows].sort((a, b) => b.score - a.score)[0]);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<"score" | "value" | "time">("score");

  const stats = useMemo(() => {
    const c = { low: 0, medium: 0, high: 0 };
    rows.forEach((r) => c[r.level]++);
    const bins = Array.from({ length: 10 }, (_, i) => ({ bin: `${i * 10}-${i * 10 + 9}`, count: 0, mid: i * 10 + 5 }));
    rows.forEach((r) => { const b = bins[Math.min(9, Math.floor(r.score / 10))]; if (b) b.count++; });
    const fx = new Map<string, number>();
    rows.forEach((r) => r.factors.forEach((f) => f.feature !== "Baseline" && fx.set(f.feature, (fx.get(f.feature) ?? 0) + 1)));
    return {
      c, bins,
      avg: Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length),
      vol: rows.reduce((s, r) => s + r.value, 0),
      factors: [...fx.entries()].map(([feature, count]) => ({ feature, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    };
  }, [rows]);

  const shown = rows.filter((r) => filter === "all" || r.level === filter).sort((a, b) => sort === "score" ? b.score - a.score : sort === "value" ? b.value - a.value : b.timeStamp - a.timeStamp);
  const exportCsv = () => downloadFile("scored-transactions.csv", toCsv(rows.map((r) => ({ hash: r.hash, from: r.from, to: r.to, value_eth: r.value, gas_gwei: r.gasPrice, score: r.score, level: r.level, top_factors: r.factors.filter((f) => f.feature !== "Baseline").map((f) => f.feature).join("; ") }))));

  return (
    <>
      <SourceNote source={resp.source} note={resp.note ?? ""} />
      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
        <Stat label="Transactions" value={rows.length} />
        <Stat label="Average score" value={stats.avg} />
        <Stat label="High risk" value={stats.c.high} hint={`${Math.round((stats.c.high / rows.length) * 100)}% of batch`} />
        <Stat label="Medium risk" value={stats.c.medium} />
        <Stat label="Volume" value={`${stats.vol.toFixed(2)}`} hint="ETH" />
      </div>
      <div className="mb-6 grid gap-5 lg:grid-cols-3">
        <Panel title="Risk distribution">
          <ResponsiveContainer width="100%" height={200}>
            <PieChart><Pie data={(["low", "medium", "high"] as const).map((k) => ({ name: k, value: stats.c[k] }))} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={2} stroke="var(--card)">
              {(["low", "medium", "high"] as const).map((k) => <Cell key={k} fill={riskColor(k)} />)}
            </Pie><Tooltip {...tt} /></PieChart>
          </ResponsiveContainer>
          <div className="flex justify-center gap-4 text-xs text-muted-foreground">{(["low", "medium", "high"] as const).map((k) => <span key={k} className="flex items-center gap-1.5 capitalize"><span className="h-2 w-2 rounded-full" style={{ background: riskColor(k) }} />{k} {stats.c[k]}</span>)}</div>
        </Panel>
        <Panel title="Score histogram">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={stats.bins}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="bin" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} /><YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} width={28} /><Tooltip {...tt} cursor={{ fill: "var(--muted)" }} />
              <Bar dataKey="count" radius={[3, 3, 0, 0]}>{stats.bins.map((b) => <Cell key={b.bin} fill={riskColor(b.mid >= 65 ? "high" : b.mid >= 35 ? "medium" : "low")} />)}</Bar></BarChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Value vs. risk">
          <ResponsiveContainer width="100%" height={220}>
            <ScatterChart><CartesianGrid stroke="var(--border)" /><XAxis type="number" dataKey="value" name="ETH" tickCount={5} tickFormatter={(v: number) => Number(v.toPrecision(2)).toString()} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} /><YAxis type="number" dataKey="score" name="Score" domain={[0, 100]} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} width={28} /><ZAxis range={[40, 40]} /><Tooltip {...tt} />
              <Scatter data={rows} onClick={(d) => setSel(d as unknown as ScoredTx)}>{rows.map((r) => <Cell key={r.hash} fill={riskColor(r.level)} fillOpacity={0.75} />)}</Scatter></ScatterChart>
          </ResponsiveContainer>
        </Panel>
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Panel className="lg:col-span-3" title="Transactions" action={
          <div className="flex gap-2">
            <Select value={filter} onValueChange={setFilter}><SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger><SelectContent>{["all", "high", "medium", "low"].map((v) => <SelectItem key={v} value={v} className="capitalize">{v}</SelectItem>)}</SelectContent></Select>
            <Select value={sort} onValueChange={(v) => setSort(v as typeof sort)}><SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="score">By score</SelectItem><SelectItem value="value">By value</SelectItem><SelectItem value="time">By time</SelectItem></SelectContent></Select>
            <Button size="sm" variant="outline" onClick={exportCsv}><Download className="h-3.5 w-3.5" />Export</Button>
          </div>}>
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground"><tr className="border-b border-border"><th className="py-2 font-medium">Hash</th><th className="font-medium">From → To</th><th className="text-right font-medium">ETH</th><th className="text-right font-medium">Score</th><th className="pl-3 font-medium">Level</th></tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={r.hash} onClick={() => setSel(r)} className={`cursor-pointer border-b border-border/60 hover:bg-muted ${sel?.hash === r.hash ? "bg-muted" : ""}`}>
                  <td className="py-2 font-mono text-xs">{shortAddr(r.hash)}</td>
                  <td className="font-mono text-xs text-muted-foreground">{shortAddr(r.from)} → {shortAddr(r.to)}</td>
                  <td className="text-right font-mono text-xs">{r.value.toFixed(3)}</td>
                  <td className="text-right font-mono">{r.score}</td>
                  <td className="pl-3"><RiskBadge level={r.level} /></td>
                </tr>))}</tbody>
            </table>
          </div>
        </Panel>
        <div className="space-y-5 lg:col-span-2">
          {sel && <Explain tx={sel} />}
          <Panel title="Most common risk drivers">
            {stats.factors.length ? <ResponsiveContainer width="100%" height={Math.max(120, stats.factors.length * 28)}>
              <BarChart data={stats.factors} layout="vertical" margin={{ left: 10 }}><XAxis type="number" hide allowDecimals={false} /><YAxis type="category" dataKey="feature" width={130} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} /><Tooltip {...tt} cursor={{ fill: "var(--muted)" }} /><Bar dataKey="count" fill="var(--chart-1)" radius={[0, 3, 3, 0]} /></BarChart>
            </ResponsiveContainer> : <p className="text-sm text-muted-foreground">No risk drivers triggered.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}

function Explain({ tx }: { tx: ScoredTx }) {
  const max = Math.max(1, ...tx.factors.map((f) => Math.abs(f.contribution)));
  return (
    <Panel title="Explanation">
      <ScoreDial score={tx.score} level={tx.level} />
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Hash</dt><dd className="truncate font-mono">{tx.hash.startsWith("0x") && tx.hash.length === 66 ? <a className="underline decoration-border underline-offset-2" href={`https://etherscan.io/tx/${tx.hash}`} target="_blank" rel="noreferrer">{tx.hash}</a> : tx.hash}</dd>
        <dt className="text-muted-foreground">From</dt><dd className="truncate font-mono">{tx.from}</dd>
        <dt className="text-muted-foreground">To</dt><dd className="truncate font-mono">{tx.to || "contract creation"}</dd>
        <dt className="text-muted-foreground">Value</dt><dd className="font-mono">{tx.value} ETH · {tx.gasPrice.toFixed(1)} gwei</dd>
      </dl>
      <div className="mt-5 space-y-3">
        <div className="text-xs font-medium text-muted-foreground">Feature contributions</div>
        {tx.factors.length ? tx.factors.map((f) => (
          <div key={f.feature}>
            <div className="flex justify-between text-xs"><span className="text-foreground">{f.feature}</span><span className="font-mono text-muted-foreground">{f.contribution > 0 ? "+" : ""}{f.contribution}</span></div>
            <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${(Math.abs(f.contribution) / max) * 100}%`, background: f.contribution > 0 ? riskColor(tx.level) : "var(--risk-low)" }} /></div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{f.detail}</div>
          </div>
        )) : <p className="text-xs text-muted-foreground">The model returned no explanation for this transaction.</p>}
      </div>
    </Panel>
  );
}
