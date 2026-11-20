import { useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Copy, Download, FileJson, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { downloadFile, PageHeader, Panel, RiskBadge, Stat } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { scanContractCode } from "@/lib/analysis.functions";
import { toCsv } from "@/lib/csv";
import { diveLabel, diveQuery, type DiveReport } from "@/lib/dive";

export const Route = createFileRoute("/contracts")({
  head: () => ({ meta: [
    { title: "DIVE Smart Contract Vulnerability Detection — Chainsight" },
    { name: "description", content: "Scan an original DIVE Solidity contract with the frozen hybrid model." },
  ] }),
  component: ContractsPage,
});

function ContractsPage() {
  const scan = useServerFn(scanContractCode);
  const [code, setCode] = useState("");
  const [filename, setFilename] = useState<string>();
  const [pending, setPending] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{ report: DiveReport; source: string } | null>(null);

  async function openFile(file: File) {
    setError(null);
    setCompleted(null);
    setReading(true);
    try {
      if (!/\.sol$/i.test(file.name) || file.size > 800_000) throw new Error("Choose an original DIVE .sol file within the source limit.");
      const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const parsed = diveQuery.safeParse({ code: source, filename: file.name });
      if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
      setCode(source);
      setFilename(file.name);
    } catch (failure) {
      setError(failure instanceof TypeError ? "The file could not be read as UTF-8 Solidity source." : (failure as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setCompleted(null);
    const parsed = diveQuery.safeParse({ code, filename });
    if (!parsed.success) {
      setError(parsed.error.issues[0]!.message);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const response = await scan({ data: parsed.data });
      setError(response.error);
      if (response.result) setCompleted({ report: response.result, source: code });
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <div className="mx-auto max-w-7xl">
    <PageHeader eyebrow="Module 2" title="Smart contract vulnerability detection" description="Check an original DIVE contract across eight vulnerability classes using the frozen hybrid model." />
    <Panel className="mb-6" title="Solidity source">
      <form className="space-y-3" onSubmit={submit}>
        <label className="flex flex-wrap items-center gap-3 text-sm">Upload a .sol file
          <input type="file" accept=".sol" disabled={pending || reading} className="text-xs" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void openFile(file);
          }} />
        </label>
        {filename && <p className="text-xs text-muted-foreground">Loaded {filename}</p>}
        <Textarea aria-label="Solidity source" rows={12} value={code} disabled={pending || reading} onChange={(event) => {
          setCode(event.target.value);
          setFilename(undefined);
          setCompleted(null);
          setError(null);
        }} className="font-mono text-xs leading-relaxed" placeholder="Paste original DIVE Solidity source" spellCheck={false} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">The scanner verifies the source against the retained DIVE dataset.</p>
          <Button type="submit" disabled={reading || pending || !code.trim()}>{pending && <Loader2 className="animate-spin" />}{pending ? "Scanning…" : "Scan contract"}</Button>
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </form>
    </Panel>
    {completed && <Report report={completed.report} source={completed.source} />}
  </div>;
}

const percent = (value: number) => `${(100 * value).toFixed(2)}%`;

function Report({ report, source }: { report: DiveReport; source: string }) {
  const detected = report.predictions.filter((row) => row.detected);
  const chart = report.predictions.map((row) => ({
    label: diveLabel(row.label), score: 100 * row.hybrid_probability, threshold: 100 * row.threshold,
  }));
  const exportRows = report.predictions.map((row) => ({ ...row, label: diveLabel(row.label) }));
  const summary = [`DIVE contract ${report.contract_id} (${report.split})`, report.model,
    ...detected.map((row) => `${diveLabel(row.label)} flagged: ${percent(row.hybrid_probability)} (threshold ${percent(row.threshold)})`),
    ...(detected.length ? [] : ["No labels met their thresholds."]),
  ].join("\n");

  return <>
    <Panel className="mb-6" title="DIVE hybrid verdict" action={
      <RiskBadge level={report.potentially_vulnerable ? "high" : "none"}>
        {report.potentially_vulnerable ? "Flagged for review" : "No labels flagged"}
      </RiskBadge>
    }>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Verified DIVE contract" value={report.contract_id} />
        <Stat label="Dataset split" value={report.split} />
        <Stat label="Labels flagged" value={`${detected.length} / ${report.predictions.length}`} />
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{report.model}. Each verdict uses its saved DIVE threshold.</p>
      {report.unknown_pre_categories.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Features encoded as unknown by the frozen model include {report.unknown_pre_categories.join(", ")}.</p>}
    </Panel>
    <Panel className="mb-6" title="Scores and frozen thresholds">
      <ResponsiveContainer width="100%" height={350}>
        <BarChart data={chart} layout="vertical" margin={{ right: 25 }}>
          <CartesianGrid stroke="var(--border)" horizontal={false} />
          <XAxis type="number" domain={[0, 100]} tickFormatter={(value) => `${value}%`} />
          <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
          <Tooltip formatter={(value: number) => percent(value / 100)} />
          <Legend />
          <Bar dataKey="score" name="Hybrid score" fill="var(--chart-1)" />
          <Bar dataKey="threshold" name="Decision threshold" fill="var(--chart-2)" />
        </BarChart>
      </ResponsiveContainer>
    </Panel>
    <Panel className="mb-6" title="Model predictions">
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr><th className="py-2">Label</th><th>TF-IDF</th><th>LightGBM</th><th>Hybrid</th><th>Threshold</th><th>Verdict</th></tr></thead>
          <tbody>{report.predictions.map((row) => <tr key={row.label} className="border-t border-border">
            <td className="py-2">{diveLabel(row.label)}</td>
            <td className="font-mono">{percent(row.tfidf_probability)}</td><td className="font-mono">{percent(row.lightgbm_probability)}</td>
            <td className="font-mono">{percent(row.hybrid_probability)}</td><td className="font-mono">{percent(row.threshold)}</td>
            <td><RiskBadge level={row.detected ? "high" : "none"}>{row.detected ? "Flagged" : "Below threshold"}</RiskBadge></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => downloadFile("contract-audit.json", JSON.stringify(report, null, 2), "application/json")}><FileJson />Export full report (JSON)</Button>
        <Button variant="outline" onClick={() => downloadFile("contract-findings.csv", toCsv(exportRows))}><Download />Export predictions (CSV)</Button>
        <Button variant="outline" onClick={() => navigator.clipboard.writeText(summary).then(() => toast.success("Summary copied"), () => toast.error("Could not copy the summary"))}><Copy />Copy summary</Button>
      </div>
    </Panel>
    <Panel title="Submitted source">
      <pre className="max-h-96 overflow-auto rounded bg-muted p-3 text-xs">{source}</pre>
    </Panel>
  </>;
}
