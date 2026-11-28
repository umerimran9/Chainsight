import { ArrowDown, ArrowUp, Download, ExternalLink } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BcccExplanation } from "@/components/app/BcccExplanation";
import { Panel, RiskBadge, Stat, downloadFile } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { bcccFeature, bcccRiskSignals, describeBcccDecision, describeBcccRisk, signedBcccImpact } from "@/lib/bccc-explanation";
import type { BcccBatchReport, BcccScore } from "@/lib/bccc";

export function TransactionReport({ result }: { result: BcccScore | BcccBatchReport }) {
  const live = result.source === "bccc_dataset";
  const identity = live ? result.hash : "row-" + result.row;
  const details = live ? "Ethereum block " + result.blockNumber + " \u00b7 Risk assessment from archived transaction data"
    : "Data row " + result.row + " \u00b7 " + (result.source === "bccc_csv" ? "CSV" : "JSON") + " upload";
  const { explanation } = result;
  const decision = describeBcccDecision(result);
  const signals = bcccRiskSignals(explanation, result.source);
  const overview = describeBcccRisk(signals, result.alert);
  const summary = signals.map(signal => {
    const effect = signal.raised ? "raised" : "lowered";
    return signal.label + " " + effect + " the risk score (" + signal.impact + "). " + signal.review;
  });

  return (
    <div className="space-y-5">
      <Panel title={live ? "Ethereum transaction details" : "Uploaded transaction details"} action={
        <Button size="sm" variant="outline" onClick={() => downloadFile(
          "transaction-analysis-" + identity + ".json", JSON.stringify({ ...result, decision, summary, overview }, null, 2), "application/json",
        )}>
          <Download aria-hidden="true" />Export report
        </Button>
      }>
        {result.hash && <p className="break-all font-mono text-sm">{result.hash}</p>}
        <p className="mt-2 text-sm text-muted-foreground">{details}</p>
      </Panel>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Transaction risk score" value={result.score.toFixed(6)} />
        <Stat label="Alert threshold" value={result.threshold.toFixed(6)} />
        <Stat label="Risk verdict" value={<RiskBadge level={result.alert ? "high" : "low"}>{result.alert ? "Alert" : "Below threshold"}</RiskBadge>} />
      </div>

      <Panel title={result.alert ? "Why this transaction was flagged" : "Review outcome"}>
        <p className="text-sm leading-relaxed">{overview}</p>
      </Panel>

      {signals.length > 0 && (
        <section aria-labelledby="key-risk-signals">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="key-risk-signals" className="font-sans text-base font-semibold">Key risk signals</h2>
            {result.hash && <Button variant="outline" size="sm" asChild>
              <a href={"https://etherscan.io/tx/" + result.hash} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />Inspect on Etherscan
              </a>
            </Button>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {signals.map(({ feature, label, observation, review, raised, impact }) => (
              <article key={feature} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 shadow-soft">
                <h3 className="text-sm font-semibold">{label}</h3>
                <p className="text-sm text-muted-foreground">{observation}</p>
                <p className={"flex flex-wrap items-center gap-2 text-sm font-medium " + (raised ? "text-risk-high" : "text-risk-low")}>
                  {raised ? <ArrowUp aria-hidden="true" size={15} /> : <ArrowDown aria-hidden="true" size={15} />}
                  <span>{raised ? "Raised risk score" : "Lowered risk score"}</span>
                  <span className="font-mono tabular-nums">{impact}</span>
                </p>
                <p className="mt-auto border-t border-border pt-2 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">What to check. </span>{review}
                </p>
              </article>
            ))}
          </div>
        </section>
      )}

      <DetectionGraphs result={result} />
      <details className="rounded-lg border border-border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">Technical details</summary>
        <div className="mt-4"><BcccExplanation explanation={explanation} /></div>
      </details>
    </div>
  );
}

const tooltip = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, maxWidth: 165, whiteSpace: "normal" } };

function DetectionGraphs({ result }: { result: BcccScore | BcccBatchReport }) {
  const { explanation } = result;
  const outputs = [{ name: "Reference score", value: explanation.baseline }, { name: "Risk score", value: result.score }];
  const effects = explanation.drivers.map((driver) => ({ feature: driver.feature, label: bcccFeature(driver.feature).label, impact: driver.contribution }));
  effects.push({ feature: "other", label: "Other signals combined", impact: explanation.otherImpact });
  const scoreMax = Math.min(1, Math.max(0.1, result.score, result.threshold, explanation.baseline) * 1.18);
  const effectMax = Math.max(0.000001, ...effects.map(({ impact }) => Math.abs(impact))) * 1.12;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Panel title="Transaction risk vs. alert threshold" className="min-w-0 overflow-hidden">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart layout="vertical" data={outputs} margin={{ left: 8, right: 25, top: 12 }}>
            <CartesianGrid stroke="var(--border)" horizontal={false} />
            <XAxis type="number" domain={[0, scoreMax]} tickFormatter={(value: number) => Number(value.toFixed(3)).toString()} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <YAxis type="category" dataKey="name" width={93} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <Tooltip {...tooltip} formatter={(value) => Number(value).toFixed(6)} />
            <Bar dataKey="value" name="Score" radius={[0, 4, 4, 0]} isAnimationActive={false}>
              <Cell fill="var(--chart-2)" /><Cell fill={result.alert ? "var(--risk-high)" : "var(--chart-1)"} />
            </Bar>
            <ReferenceLine x={result.threshold} stroke="var(--foreground)" strokeWidth={1.5} strokeDasharray="4 4" />
          </BarChart>
        </ResponsiveContainer>
        <p className="mt-2 text-xs text-muted-foreground">The reference score shows where the risk breakdown starts. Chainsight flags the transaction when its final score reaches the dashed threshold ({result.threshold.toFixed(6)}).</p>
      </Panel>

      <Panel title="What raised or lowered the risk score" className="min-w-0 overflow-hidden">
        <p className="mb-2 text-xs text-muted-foreground">Left bars lowered the score. Right bars raised it. Hover over a bar for the exact contribution.</p>
        <ResponsiveContainer width="100%" height={Math.max(200, effects.length * 42)}>
          <BarChart layout="vertical" data={effects} margin={{ left: 0, right: 14, top: 4 }}>
            <CartesianGrid stroke="var(--border)" horizontal={false} />
            <XAxis type="number" domain={[-effectMax, effectMax]} tickFormatter={(value: number) => value === 0 ? "0" : Number(value.toPrecision(2)).toString()} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
            <YAxis type="category" dataKey="label" width={140} interval={0} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
            <Tooltip {...tooltip} formatter={(value) => signedBcccImpact(Number(value))} />
            <ReferenceLine x={0} stroke="var(--muted-foreground)" />
            <Bar dataKey="impact" name="Effect on score" isAnimationActive={false}>
              {effects.map((entry) => <Cell key={entry.feature} fill={entry.impact > 0 ? "var(--risk-high)" : "var(--chart-2)"} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  );
}
