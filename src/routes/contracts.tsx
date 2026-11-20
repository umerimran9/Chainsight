import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Copy, Download, FileJson, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { scanContractCode } from "@/lib/analysis.functions";
import { toCsv } from "@/lib/csv";
import { levelOf, type ContractReport, type VulnResult } from "@/lib/types";
import { PageHeader, Panel, RiskBadge, ScoreDial, SourceNote, Stat, downloadFile, riskColor } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";

export const Route = createFileRoute("/contracts")({
  head: () => ({
    meta: [
      { title: "Smart Contract Vulnerability Detection — Chainsight" },
      { name: "description", content: "Scan Solidity code for reentrancy, access control, arithmetic and 5 more vulnerability classes." },
      { property: "og:title", content: "Smart Contract Vulnerability Detection — Chainsight" },
      { property: "og:description", content: "Eight-label smart contract vulnerability scanning with visual reports." },
    ],
  }),
  component: ContractsPage,
});

const SAMPLE = `pragma solidity ^0.6.0;

contract Vault {
    mapping(address => uint) public balances;
    address public owner;

    function initialize() public { owner = msg.sender; }

    function deposit() public payable { balances[msg.sender] += msg.value; }

    function withdraw(uint amount) public {
        require(balances[msg.sender] >= amount);
        (bool ok, ) = msg.sender.call{value: amount}("");
        balances[msg.sender] -= amount;
    }

    function lottery() public {
        if (block.timestamp % 7 == 0) msg.sender.transfer(address(this).balance);
    }

    function kill() public { require(tx.origin == owner); selfdestruct(payable(owner)); }
}`;

const tt = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 } };
const SEV_ORDER = ["critical", "high", "medium", "low", "none"] as const;

function ContractsPage() {
  const scan = useServerFn(scanContractCode);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<ContractReport | null>(null);
  const [submitted, setSubmitted] = useState("");

  const go = async () => {
    setLoading(true);
    try { setReport(await scan({ data: { code } })); setSubmitted(code); } catch (e) { toast.error((e as Error).message); } finally { setLoading(false); }
  };

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 2" title="Smart contract vulnerability detection" description="Paste Solidity source to check it across eight vulnerability classes." />
      <Panel className="mb-6" title="Contract source" action={<Button size="sm" variant="ghost" onClick={() => setCode(SAMPLE)}>Load sample</Button>}>
        <Textarea rows={14} value={code} onChange={(e) => setCode(e.target.value)} className="font-mono text-xs leading-relaxed" placeholder="pragma solidity ^0.8.0; …" />
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{code.split("\n").length} lines</span>
          <Button onClick={go} disabled={loading || code.trim().length < 10}>{loading && <Loader2 className="h-4 w-4 animate-spin" />}Scan contract</Button>
        </div>
      </Panel>
      {report && <Report report={report} code={submitted} />}
    </div>
  );
}

function Report({ report, code }: { report: ContractReport; code: string }) {
  const [threshold, setThreshold] = useState(0.1);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(() => [...report.results].sort((a, b) => b.probability - a.probability)[0]?.label ?? null);
  const radar = report.results.map((r) => ({ label: r.label.replace("Unchecked Return Values", "Unchecked Returns").replace("Denial of Service", "DoS"), p: Math.round(r.probability * 100) }));
  const sorted = [...report.results].sort((a, b) => b.probability - a.probability);
  const flagged = sorted.filter((r) => r.probability >= threshold);
  const sevCount = SEV_ORDER.map((s) => ({ s, n: report.results.filter((r) => r.severity === s).length }));
  const lines = code.split("\n");
  const lineHits = useMemo(() => {
    const m = new Map<number, VulnResult[]>();
    report.results.forEach((r) => r.probability >= threshold && r.findings.forEach((f) => m.set(f.line, [...(m.get(f.line) ?? []), r])));
    return m;
  }, [report, threshold]);

  const summary = `Contract risk ${report.overall}/100 (${levelOf(report.overall)}).\n` + flagged.map((r) => `- ${r.label}: ${Math.round(r.probability * 100)}% (${r.severity}) — ${r.recommendation}`).join("\n");

  return (
    <>
      <SourceNote source={report.source} note={report.note ?? ""} />
      <div className="mb-6 grid gap-4 md:grid-cols-[auto_1fr]">
        <Panel><ScoreDial score={report.overall} level={levelOf(report.overall)} label="Contract risk" /></Panel>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Stat label="Lines" value={report.metrics.lines} />
          <Stat label="Functions" value={report.metrics.functions} />
          <Stat label="External calls" value={report.metrics.externalCalls} />
          <Stat label="Payable" value={report.metrics.payable} />
          <Stat label="Compiler" value={<span className="text-base">{report.metrics.pragma}</span>} hint={`${report.metrics.modifiers} modifiers`} />
        </div>
      </div>
      <div className="mb-6 grid gap-5 lg:grid-cols-3">
        <Panel title="Vulnerability profile">
          <ResponsiveContainer width="100%" height={260}>
            <RadarChart data={radar} outerRadius="58%"><PolarGrid stroke="var(--border)" /><PolarAngleAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} /><PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
              <Radar dataKey="p" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.18} /><Tooltip {...tt} /></RadarChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Probability by label">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={sorted.map((r) => ({ label: r.label, p: Math.round(r.probability * 100), sev: r.severity }))} layout="vertical" margin={{ left: 10 }}>
              <CartesianGrid stroke="var(--border)" horizontal={false} /><XAxis type="number" domain={[0, 100]} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} /><YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} /><Tooltip {...tt} cursor={{ fill: "var(--muted)" }} />
              <Bar dataKey="p" radius={[0, 3, 3, 0]}>{sorted.map((r) => <Cell key={r.label} fill={riskColor(r.severity)} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </Panel>
        <Panel title="Severity breakdown">
          <div className="space-y-3">
            {sevCount.map(({ s, n }) => (
              <div key={s} className="flex items-center gap-3"><div className="w-20"><RiskBadge level={s} /></div><div className="h-2 flex-1 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${(n / 8) * 100}%`, background: riskColor(s) }} /></div><span className="w-4 text-right font-mono text-sm">{n}</span></div>
            ))}
          </div>
          <div className="mt-6 border-t border-border pt-4">
            <div className="text-xs text-muted-foreground">Flag threshold: <span className="font-mono text-foreground">{Math.round(threshold * 100)}%</span></div>
            <input type="range" min={0} max={0.9} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="mt-2 w-full accent-primary" />
          </div>
        </Panel>
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Panel className="lg:col-span-3" title={`Findings (${flagged.length} labels above threshold)`}>
          <div className="divide-y divide-border">
            {sorted.map((r) => (
              <div key={r.label} className="py-3">
                <button onClick={() => setOpen(open === r.label ? null : r.label)} className="flex w-full items-center gap-3 text-left">
                  <span className="flex-1 text-sm font-medium text-foreground">{r.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">{Math.round(r.probability * 100)}%</span>
                  <RiskBadge level={r.severity} />
                </button>
                {open === r.label && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Fix: </span>{r.recommendation}</p>
                    {r.findings.length ? r.findings.map((f, i) => (
                      <div key={i} className="rounded border border-border bg-muted px-3 py-2"><div className="text-[11px] text-muted-foreground">Line {f.line} · {f.reason}</div><code className="mt-0.5 block truncate font-mono text-xs text-foreground">{f.snippet}</code></div>
                    )) : <p className="text-xs text-muted-foreground">No matching code locations.</p>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Panel>
        <div className="space-y-5 lg:col-span-2">
          <Panel title="Analyst actions">
            <div className="grid gap-2">
              <Button variant="outline" className="justify-start" onClick={() => downloadFile("contract-audit.json", JSON.stringify(report, null, 2), "application/json")}><FileJson className="h-4 w-4" />Export full report (JSON)</Button>
              <Button variant="outline" className="justify-start" onClick={() => downloadFile("contract-findings.csv", toCsv(report.results.flatMap((r) => (r.findings.length ? r.findings : [{ line: "", snippet: "", reason: "" }]).map((f) => ({ label: r.label, probability: r.probability, severity: r.severity, line: f.line, reason: f.reason, snippet: f.snippet })))))}><Download className="h-4 w-4" />Export findings (CSV)</Button>
              <Button variant="outline" className="justify-start" onClick={() => { navigator.clipboard.writeText(summary); toast.success("Summary copied"); }}><Copy className="h-4 w-4" />Copy summary for ticket</Button>
            </div>
          </Panel>
          <Panel title="Remediation checklist">
            {flagged.length ? <div className="space-y-2.5">{flagged.map((r) => (
              <label key={r.label} className="flex items-start gap-2.5 text-sm"><Checkbox checked={!!done[r.label]} onCheckedChange={(v) => setDone({ ...done, [r.label]: !!v })} className="mt-0.5" /><span className={done[r.label] ? "text-muted-foreground line-through" : "text-foreground"}>{r.recommendation}</span></label>
            ))}<div className="pt-2 text-xs text-muted-foreground">{Object.values(done).filter(Boolean).length} of {flagged.length} addressed</div></div> : <p className="text-sm text-muted-foreground">Nothing flagged above threshold.</p>}
          </Panel>
        </div>
      </div>
      <Panel className="mt-5" title="Source heatmap">
        <div className="max-h-[480px] overflow-auto rounded border border-border bg-muted font-mono text-xs">
          {lines.map((ln, i) => { const hits = lineHits.get(i + 1); const top = hits?.sort((a, b) => b.probability - a.probability)[0];
            return (
              <div key={i} className="flex" style={top ? { background: `color-mix(in oklab, ${riskColor(top.severity)} 14%, transparent)` } : undefined} title={hits?.map((h) => h.label).join(", ")}>
                <span className="w-10 shrink-0 select-none border-r border-border pr-2 text-right text-muted-foreground">{i + 1}</span>
                <span className="flex-1 whitespace-pre px-3">{ln || " "}</span>
                {hits && <span className="shrink-0 pr-3 text-[10px] text-muted-foreground">{[...new Set(hits.map((h) => h.label))].join(" · ")}</span>}
              </div>);
          })}
        </div>
      </Panel>
    </>
  );
}
