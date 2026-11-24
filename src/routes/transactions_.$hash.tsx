import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Download } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BcccExplanation } from "@/components/app/BcccExplanation";
import { PageHeader, Panel, RiskBadge, Stat, downloadFile } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { scoreBcccHash } from "@/lib/analysis.functions";
import { bcccFeature, describeBcccDecision, formatBcccInput, signedBcccImpact } from "@/lib/bccc-explanation";
import { bcccQuery, type BcccScore } from "@/lib/bccc";

export const Route = createFileRoute("/transactions_/$hash")({
  head: () => ({ meta: [{ title: "BCCC transaction analysis ? Chainsight" }] }),
  loader: ({ params, context: { queryClient } }) => {
    const query = bcccQuery.safeParse({ hash: params.hash });
    if (!query.success) return { result: null, error: "Enter a valid Ethereum transaction hash." };
    return queryClient.fetchQuery({
      queryKey: ["bccc-transaction-analysis", query.data.hash],
      queryFn: () => scoreBcccHash({ data: query.data }),
      staleTime: (request) => request.state.data?.result ? Infinity : 0,
      gcTime: Infinity,
    });
  },
  pendingComponent: () => <p role="status" className="p-6 text-sm text-muted-foreground">Computing the tuned RF score and explanation?</p>,
  component: TransactionAnalysis,
});

function TransactionAnalysis() {
  const { result, error } = Route.useLoaderData();
  return (
    <div className="mx-auto max-w-6xl">
      <Button variant="ghost" size="sm" asChild className="-ml-3 mb-3">
        <Link to="/transactions"><ArrowLeft aria-hidden="true" />Back to transactions</Link>
      </Button>
      <PageHeader eyebrow="Module 1" title="Transaction analysis" description="Tuned Random Forest score and TreeSHAP explanation for this BCCC record." />
      {result ? <TransactionReport result={result} /> : (
        <Panel title="Transaction unavailable"><p role="alert" className="text-sm text-destructive">{error ?? "The BCCC score is unavailable."}</p></Panel>
      )}
    </div>
  );
}

function TransactionReport({ result }: { result: BcccScore }) {
  const { explanation } = result;
  const decision = describeBcccDecision(result);
  const largest = [
    explanation.drivers.find((driver) => driver.contribution > 0),
    explanation.drivers.find((driver) => driver.contribution < 0),
  ].filter((driver) => driver !== undefined);
  const summary = largest.map(({ feature, modelValue, contribution }) => {
    const { label, meaning } = bcccFeature(feature);
    return label + (meaning ? " (" + meaning + ")" : "") + " had a model input value of " + formatBcccInput(modelValue)
      + " and " + (contribution > 0 ? "raised" : "lowered") + " the score by " + Math.abs(contribution).toFixed(6) + ".";
  });

  return (
    <div className="space-y-5">
      <Panel title="BCCC record" action={
        <Button size="sm" variant="outline" onClick={() => downloadFile(
          "bccc-" + result.hash + ".json", JSON.stringify({ ...result, decision, summary }, null, 2), "application/json",
        )}>
          <Download aria-hidden="true" />Export report
        </Button>
      }>
        <p className="break-all font-mono text-sm">{result.hash}</p>
        <p className="mt-2 text-sm text-muted-foreground">Block {result.blockNumber} ? {result.featureCount} model inputs</p>
      </Panel>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="RF score" value={result.score.toFixed(6)} />
        <Stat label="Alert threshold" value={result.threshold.toFixed(6)} />
        <Stat label="Model decision" value={<RiskBadge level={result.alert ? "high" : "low"}>{result.alert ? "Alert" : "Below threshold"}</RiskBadge>} />
      </div>

      <Panel title={result.alert ? "Why the model flagged this transaction" : "Why the model stayed below threshold"}>
        <p className="text-sm">{decision}</p>
        {summary.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {summary.map((text) => <li key={text}>{text}</li>)}
        </ul>}
        <p className="mt-3 text-xs text-muted-foreground">The RF decision is a review signal based on BCCC labels. TreeSHAP explains this model?s score.</p>
      </Panel>

      <DetectionGraphs result={result} />
      <BcccExplanation explanation={explanation} />
    </div>
  );
}

const tooltip = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 } };

function DetectionGraphs({ result }: { result: BcccScore }) {
  const { explanation } = result;
  const outputs = [{ name: "Baseline", value: explanation.baseline }, { name: "RF score", value: result.score }];
  const effects = explanation.drivers.map((driver) => ({ label: bcccFeature(driver.feature).label, impact: driver.contribution }));
  effects.push({ label: "Other inputs", impact: explanation.otherImpact });
  const scoreMax = Math.min(1, Math.max(0.1, result.score, result.threshold, explanation.baseline) * 1.18);
  const effectMax = Math.max(0.000001, ...effects.map(({ impact }) => Math.abs(impact))) * 1.12;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Score against the alert threshold">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart layout="vertical" data={outputs} margin={{ left: 8, right: 25, top: 12 }}>
            <CartesianGrid stroke="var(--border)" horizontal={false} />
            <XAxis type="number" domain={[0, scoreMax]} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <YAxis type="category" dataKey="name" width={66} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <Tooltip {...tooltip} formatter={(value) => Number(value).toFixed(6)} />
            <ReferenceLine x={result.threshold} stroke="var(--risk-high)" strokeDasharray="4 4" />
            <Bar dataKey="value" name="Model output" radius={[0, 4, 4, 0]} isAnimationActive={false}>
              <Cell fill="var(--chart-2)" /><Cell fill={result.alert ? "var(--risk-high)" : "var(--chart-1)"} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <p className="mt-2 text-xs text-muted-foreground">The dashed line marks the saved alert threshold at {result.threshold.toFixed(6)}.</p>
      </Panel>

      <Panel title="Features that moved the score">
        <ResponsiveContainer width="100%" height={Math.max(200, effects.length * 31)}>
          <BarChart layout="vertical" data={effects} margin={{ left: 0, right: 14, top: 4 }}>
            <CartesianGrid stroke="var(--border)" horizontal={false} />
            <XAxis type="number" domain={[-effectMax, effectMax]} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
            <YAxis type="category" dataKey="label" width={124} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
            <Tooltip {...tooltip} formatter={(value) => signedBcccImpact(Number(value))} />
            <ReferenceLine x={0} stroke="var(--border)" />
            <Bar dataKey="impact" name="Effect on score" isAnimationActive={false}>
              {effects.map((entry) => <Cell key={entry.label} fill={entry.impact > 0 ? "var(--risk-high)" : "var(--chart-2)"} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  );
}
