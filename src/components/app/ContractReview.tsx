import { useEffect, useMemo, useRef } from "react";
import { Bar, BarChart, Cell, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { reviewSource } from "@/lib/contract-source-review";
import { ChevronDown, Copy, Download, FileJson } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadFile, Panel, RiskBadge } from "@/components/app/ui-bits";
import { diveLabel, type DiveReport } from "@/lib/dive";
import { useModuleState } from "@/lib/module-state";
import { toCsv } from "@/lib/csv";

type Label = DiveReport["predictions"][number]["label"];
const checkNames: Record<Label, string> = {
  Reentrancy: "Repeated withdrawals", "Access Control": "Unprotected permissions",
  Arithmetic: "Calculation errors", "Unchecked Return Values": "Unnoticed failed transfers",
  DoS: "Blocked contract actions", "Bad Randomness": "Predictable random outcomes",
  "Front Running": "Transaction order abuse", "Time manipulation": "Unreliable timing checks",
};
const pct = (value: number) => (value * 100).toFixed(2) + "%";
const reviewGuidance = {
  Reentrancy: {
    impact: "Repeated execution could leave balances or other stored state inconsistent.",
    review: "Check the order of state updates and external calls in withdrawal and settlement functions.",
  },
  "Access Control": {
    impact: "Privileged operations could be available to an unintended caller.",
    review: "Verify the required role for each administrative function and check who can grant that role.",
  },
  Arithmetic: {
    impact: "Balance, fee, or allocation calculations could produce incorrect amounts.",
    review: "Check numeric bounds, rounding, and unit conversions in calculations that move or account for funds.",
  },
  "Unchecked Return Values": {
    impact: "A failed operation could be recorded as successful.",
    review: "Check how callers handle return values from token transfers and low-level calls before updating balances.",
  },
  DoS: {
    impact: "Users could lose access to withdrawals, payouts, or other essential operations.",
    review: "Review payout and withdrawal paths for unbounded work or external calls whose failure could block completion.",
  },
  "Bad Randomness": {
    impact: "Draws or allocations could produce predictable outcomes.",
    review: "Identify the randomness source and verify how it is used when value or privileges are allocated.",
  },
  "Front Running": {
    impact: "Transaction ordering could change the price, allocation, or settlement a user receives.",
    review: "Check the user-defined price limits, deadlines, and ordering assumptions in settlement logic.",
  },
  "Time manipulation": {
    impact: "Time-sensitive operations could settle outside their intended window.",
    review: "Check timestamp comparisons at vesting, expiry, and auction boundaries against the intended timing rules.",
  },
} satisfies Record<DiveReport["predictions"][number]["label"], { impact: string; review: string }>;


const bands = [
  { name: "Very high", min: 0.9, level: "critical" },
  { name: "High", min: 0.7, level: "high" },
  { name: "Medium", min: 0.4, level: "medium" },
  { name: "Low", min: 0.1, level: "low" },
  { name: "Minimal", min: 0, level: "none" },
] as const;
const bandFor = (score: number) => bands.find(band => score >= band.min) ?? bands[4];
const colorFor = (score: number) => {
  const level = bandFor(score).level;
  if (level === "critical" || level === "high") return "var(--risk-high)";
  return level === "none" ? "var(--muted-foreground)" : `var(--risk-${level})`;
};

export function ContractReview({ report, source, filename }: { report: DiveReport; source: string; filename: string | null }) {
  const rows = [...report.predictions].sort((a, b) => Number(b.detected) - Number(a.detected) || b.hybrid_probability - a.hybrid_probability);
  const flagged = rows.filter(row => row.detected);
  const stateKey = "contracts.review." + report.contract_id;
  const [expanded, setExpanded] = useModuleState<Label | null>(stateKey + ".expanded", rows[0]?.label ?? null);
  const [reviewed, setReviewed] = useModuleState<Label[]>(stateKey + ".reviewed", []);
  const highest = Math.max(...rows.map(row => row.hybrid_probability));
  const analysis = useMemo(() => reviewSource(source, report.predictions.filter(row => row.detected).map(row => row.label)), [source, report]);
  const { listing } = analysis;
  const sourceViewer = useRef<HTMLDivElement>(null);
  const highlights = useMemo(() => listing.filter(line => line.cues.length > 0), [listing]);
  const [chosenNumber, setChosenNumber] = useModuleState<number | null>(stateKey + ".highlight", null);
  const activeLine = highlights.find(line => line.number === chosenNumber) ?? highlights[0];

  function centerLine(number: number) {
    const viewer = sourceViewer.current;
    const row = document.getElementById("contract-line-" + number);
    if (!viewer || !row) return;
    viewer.scrollTop += row.getBoundingClientRect().top - viewer.getBoundingClientRect().top
      - (viewer.clientHeight - row.offsetHeight) / 2;
    viewer.scrollLeft = 0;
  }

  useEffect(() => {
    if (activeLine) centerLine(activeLine.number);
  }, [activeLine]);

  function showLine(number: number, fromFinding = false) {
    setChosenNumber(number);
    if (fromFinding) document.getElementById("contract-source")?.scrollIntoView({ block: "start" });
    centerLine(number);
    document.getElementById("contract-line-" + number)?.focus({ preventScroll: true });
  }
  const stats = [["Lines", listing.length], ["Function declarations", analysis.functions], ["Low-level calls & sends", analysis.calls], ["Payable functions", analysis.payable], ["Compiler pragma", analysis.compiler]] as const;
  const [minimum, setMinimum] = useModuleState(stateKey + ".minimum", 0);
  const [technical, setTechnical] = useModuleState(stateKey + ".technical", false);
  const visible = rows.filter(row => 100 * row.hybrid_probability >= minimum);
  const samples = expanded ? listing.filter(line => line.cues.some(cue => cue.label === expanded)).slice(0, 3) : [];
  const axisLabels: Record<Label, string> = { Reentrancy: "Reentrancy", "Access Control": "Permissions", Arithmetic: "Arithmetic", "Unchecked Return Values": "Returns", DoS: "Availability", "Bad Randomness": "Randomness", "Front Running": "Ordering", "Time manipulation": "Timing" };
  const chart = report.predictions.map(row => ({ label: row.label, axis: axisLabels[row.label], score: 100 * row.hybrid_probability }));
  const orderedChart = [...chart].sort((a,b) => b.score - a.score);
  const dial = (<div className="flex items-center gap-4">
          <svg viewBox="0 0 100 100" aria-hidden="true" className="h-20 w-20 -rotate-90">
            <circle cx="50" cy="50" r="44" fill="none" stroke="var(--muted)" strokeWidth="8" />
            <circle cx="50" cy="50" r="44" fill="none" pathLength="100" strokeDasharray={`${highest * 100} 100`} strokeLinecap="round" stroke={colorFor(highest)} strokeWidth="8" />
          </svg>
          <div><p className="text-xs text-muted-foreground">Highest model score</p><p className="font-mono text-3xl">{Math.round(highest * 100)}<span className="ml-1 text-sm text-muted-foreground">/ 100</span></p>
            <RiskBadge level={flagged.length ? "high" : "none"}>{flagged.length ? "Review required" : "Below thresholds"}</RiskBadge></div>
        </div>);
  const summary = [filename || "Submitted Solidity contract", flagged.length + " of 8 checks flagged for review",
    ...flagged.map(row => checkNames[row.label] + " (" + pct(row.hybrid_probability) + "). " + reviewGuidance[row.label].review)].join("\n");
  const csv = rows.map(row => ({ ...row, check: checkNames[row.label], review_step: reviewGuidance[row.label].review, reviewed: reviewed.includes(row.label) }));
  return (
    <div className="text-foreground">
      <p className="mb-6 rounded-md border border-border bg-muted px-4 py-2 text-xs text-muted-foreground">
        Scored by the DIVE hybrid model. Each of the eight safety checks has its own review threshold.
        {report.unknown_pre_categories.length > 0 && " Some source attributes were unrecognized during scoring."}
      </p>
      <div className="mb-5 flex flex-wrap items-center gap-6">
        {dial}
        <p className="text-sm text-muted-foreground"><strong className="text-foreground">{flagged.length} of 8 issue types</strong> flagged for review · {listing.length} source lines</p>
      </div>
    <details className="mb-6 border-y border-border py-4" open={technical} onToggle={event => setTechnical(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium text-primary">Detailed charts &amp; technical information</summary>
      {technical && <div className="mt-5 space-y-6">
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-[auto_repeat(5,minmax(0,1fr))]">
          <Panel>{dial}</Panel>
          {stats.map(([label, value]) => <div key={label} className="min-w-0 rounded-lg border border-border bg-card p-4 shadow-soft">
            <div className="text-xs text-muted-foreground">{label}</div><div className="mt-2 break-words font-mono text-xl">{value}</div>
          </div>)}
        </div>
        <div className="grid gap-5 xl:grid-cols-3">
          <Panel title="Security check overview" className="min-w-0">
            <ResponsiveContainer width="100%" height={252}><RadarChart data={chart} outerRadius="55%">
              <PolarGrid stroke="var(--border)" /><PolarAngleAxis dataKey="axis" tick={{ fontSize: 9, fill: "var(--muted-foreground)" }} />
              <PolarRadiusAxis domain={[0,100]} tick={false} axisLine={false} />
              <Radar dataKey="score" name="Model score" stroke="var(--primary)" fill="var(--primary)" fillOpacity={0.17} />
              <Tooltip formatter={value => Number(value).toFixed(2) + "%"} />
            </RadarChart></ResponsiveContainer>
          </Panel>
          <Panel title="Model score for each issue" className="min-w-0">
            <ResponsiveContainer width="100%" height={252}><BarChart data={orderedChart} layout="vertical" margin={{ left: 0, right: 8 }}>
              <XAxis type="number" domain={[0,100]} ticks={[0,25,50,75,100]} tick={{ fontSize: 10 }} />
              <YAxis dataKey="axis" type="category" width={76} tick={{ fontSize: 10 }} />
              <Tooltip formatter={value => Number(value).toFixed(2) + "%"} /><Bar dataKey="score" name="Model score" radius={[0,3,3,0]}>
                {orderedChart.map(item => <Cell key={item.label} fill={colorFor(item.score / 100)} />)}
              </Bar>
            </BarChart></ResponsiveContainer>
          </Panel>
          <Panel title="Score breakdown"><div className="space-y-3">{bands.map(band => {
            const count = rows.filter(row => bandFor(row.hybrid_probability) === band).length;
            return <div key={band.name} title={band.name + " band starts at " + Math.round(band.min * 100) + "%"} className="grid grid-cols-[5rem_1fr_1rem] items-center gap-2 text-sm">
              <span><RiskBadge level={band.level}>{band.name}</RiskBadge></span>
              <div className="h-2 rounded bg-muted"><div className="h-full rounded" style={{ width: `${100 * count / rows.length}%`, backgroundColor: colorFor(band.min) }} /></div><span>{count}</span>
            </div>;
          })}</div>
            <label className="mt-5 block border-t border-border pt-4 text-xs text-muted-foreground">Minimum score shown · {minimum}%
              <input className="mt-2 w-full accent-primary" type="range" min={0} max={100} value={minimum} onChange={event => setMinimum(Number(event.target.value))} /></label>
          </Panel>
        </div>
      </div>}
    </details>
    <div className="mb-6 grid items-start gap-5 lg:grid-cols-5">
      <Panel title="Safety checks" className="min-w-0 lg:col-span-3">
        <div className="divide-y divide-border">{visible.map(row => <div key={row.label}>
          <button type="button" className="flex w-full items-center gap-2 py-3 text-left text-sm" aria-expanded={expanded === row.label} onClick={() => setExpanded(expanded === row.label ? null : row.label)}>
            <span className="mr-auto font-medium">{checkNames[row.label]}</span><span className="font-mono text-xs">{pct(row.hybrid_probability)}</span>
            <RiskBadge level={bandFor(row.hybrid_probability).level}>{bandFor(row.hybrid_probability).name}</RiskBadge><ChevronDown size={16} className={expanded === row.label ? "shrink-0 rotate-180" : "shrink-0"} />
          </button>
          {expanded === row.label && <div className="space-y-2 pb-4 text-sm text-muted-foreground">
            <p>{reviewGuidance[row.label].impact}</p><p className="text-xs">{diveLabel(row.label)} · {row.detected ? "Flagged" : "Below threshold"} · Decision threshold {pct(row.threshold)}</p>
            <p><strong className="font-medium text-foreground">Review step</strong> · {reviewGuidance[row.label].review}</p>
            {samples.map(line => <button key={line.number} type="button" className="block w-full rounded border border-border bg-muted px-3 py-2 text-left" onClick={() => showLine(line.number, true)}><span className="block text-xs text-muted-foreground">Line {line.number} · {line.cues.find(cue => cue.label === row.label)?.caption}</span>
              <code className="mt-1 block whitespace-pre-wrap break-all text-xs text-foreground">{line.text.trim()}</code>
            </button>)}
            {row.detected && !samples.length && <p className="text-xs">Contract-level finding. No matching source excerpt was identified.</p>}
            <a href="#contract-source" className="text-primary underline">Inspect submitted code</a>
          </div>}
        </div>)}</div>
        {minimum > 0 && <p className="mt-3 text-xs text-muted-foreground">{visible.length} of 8 checks shown · <button className="text-primary underline" onClick={() => setMinimum(0)}>Show all</button></p>}
      </Panel>
      <div className="grid min-w-0 gap-5 lg:col-span-2">
        <Panel title="Save & share"><div className="grid gap-2">
          <Button className="justify-start" variant="outline" onClick={() => downloadFile("contract-audit.json", JSON.stringify({ ...report, reviewed_checks: reviewed }, null, 2), "application/json")}><FileJson />Download detailed report</Button>
          <Button className="justify-start" variant="outline" onClick={() => downloadFile("contract-findings.csv", toCsv(csv))}><Download />Download issue spreadsheet</Button>
          <Button className="justify-start" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(summary); toast.success("Review summary copied"); } catch { toast.error("Could not copy the summary"); } }}><Copy />Copy review summary</Button>
        </div></Panel>
        <Panel title="Fixes to review"><div className="space-y-2.5">
          {flagged.map(({ label }) => <label key={label} className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={reviewed.includes(label)} onChange={e => {
              const checked = e.target.checked;
              setReviewed(current => checked ? [...new Set([...current, label])] : current.filter(item => item !== label));
            }} />{reviewGuidance[label].review}
          </label>)}
          <p className="text-xs text-muted-foreground">{flagged.length ? `${flagged.filter(row => reviewed.includes(row.label)).length} of ${flagged.length} reviewed` : "No flagged checks to review."}</p>
        </div></Panel>
      </div>
    </div>
    <section id="contract-source" tabIndex={-1} className="scroll-mt-4"><Panel title="Highlighted code for your developer">
      {activeLine ? <div className="mb-3 rounded-md border border-risk-medium/50 bg-risk-medium/10 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="contract-highlight" className="text-sm font-semibold">Highlighted line</label>
          <select id="contract-highlight" value={activeLine.number} onChange={event => setChosenNumber(Number(event.target.value))}
            className="min-w-0 max-w-full rounded border border-input bg-card px-2 py-1 text-sm">
            {highlights.map(line => <option key={line.number} value={line.number}>
              Line {line.number} · {line.cues.map(cue => diveLabel(cue.label)).join(", ")}
            </option>)}
          </select>
          <Button type="button" variant="outline" size="sm" onClick={() => showLine(activeLine.number)}>Show in source</Button>
        </div>
        <code className="mt-2 block whitespace-pre-wrap break-all text-sm font-semibold">{activeLine.text.trim()}</code>
        <p className="mt-1 text-xs text-muted-foreground">Source pattern for review. DIVE flags issues at the contract level.</p>
      </div> : <p className="mb-3 text-sm text-muted-foreground">{flagged.length
        ? "DIVE flagged this contract, but no matching line was found for the flagged checks."
        : "No checks were flagged, so there are no highlighted lines."}</p>}
      <div ref={sourceViewer} className="max-h-[480px] overflow-auto rounded border border-border bg-muted font-mono text-xs" tabIndex={0} aria-label="Line-numbered Solidity source">
        <div className="w-max min-w-full">{listing.map(line => <div key={line.number} id={`contract-line-${line.number}`} tabIndex={-1}
          data-selected={activeLine?.number === line.number}
          className={`flex leading-5 border-l-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${line.number === activeLine?.number
            ? "border-risk-high bg-risk-high/25" : line.cues.length ? "border-risk-medium bg-risk-medium/20" : "border-transparent"}`}>
          <span aria-hidden="true" className={`sticky left-0 w-12 shrink-0 select-none border-r border-border pr-2 text-right ${line.number === activeLine?.number
            ? "bg-risk-high font-bold text-white" : "bg-card text-muted-foreground"}`}>{line.number}</span>
          <code className="flex-1 whitespace-pre px-3">{line.text || " "}</code>
          {line.cues.length > 0 && <span className="pr-3 text-[10px] text-muted-foreground">{line.cues.map(cue => diveLabel(cue.label)).join(" · ")}</span>}
        </div>)}</div>
      </div>
    </Panel></section>
  </div>);
}
