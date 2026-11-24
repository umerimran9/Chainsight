import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Download, Loader2, Upload } from "lucide-react";
import { scoreBcccCsv } from "@/lib/analysis.functions";
import { bcccCsvLimit, type BcccCsvResult, type BcccScore } from "@/lib/bccc";
import { toCsv } from "@/lib/csv";
import { useModuleState } from "@/lib/module-state";
import { BcccExplanation } from "./BcccExplanation";
import { downloadFile, Panel, RiskBadge, Stat } from "./ui-bits";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function BcccCsvUpload() {
  const score = useServerFn(scoreBcccCsv);
  const [savedText, saveText] = useModuleState("transactions.rfCsv.text", "");
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? savedText;
  const [batch, setBatch] = useModuleState<BcccCsvResult | null>("transactions.rfCsv.result", null);
  const [error, setError] = useModuleState<string | null>("transactions.rfCsv.error", null);
  const [busy, setBusy] = useModuleState("transactions.rfCsv.busy", false);
  const [selected, setSelected] = useModuleState<{ row: number; explanation: BcccScore["explanation"] } | null>("transactions.rfCsv.selected", null);
  const [alertsOnly, setAlertsOnly] = useModuleState("transactions.rfCsv.alertsOnly", false);

  function change(value: string, editing = false) {
    setDraft(editing ? value : null);
    saveText(value);
    setBatch(null);
    setError(null);
    setSelected(null);
    setAlertsOnly(false);
  }

  async function run(input: string, explainRow?: number) {
    const response = await score({ data: { csv: input, ...(explainRow === undefined ? {} : { explainRow }) } });
    if (!response.result) throw new Error(response.error || "Could not score the CSV.");
    if (explainRow === undefined) {
      setBatch(response.result);
    } else {
      const result = response.result.rows[0];
      if (!result?.explanation || result.row !== explainRow) throw new Error("Could not explain the selected row.");
      setSelected({ row: result.row, explanation: result.explanation });
    }
  }

  async function submit(file?: File, explainRow?: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSelected(null);
    if (explainRow === undefined) setBatch(null);
    try {
      let input = text;
      if (file) {
        change("");
        if (file.size > bcccCsvLimit) throw new Error("Choose a CSV up to 8 MiB.");
        input = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        change(input);
      }
      if (input.length > bcccCsvLimit) throw new Error("Choose a CSV up to 8 MiB.");
      await run(input, explainRow);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to read or score the CSV.");
    } finally {
      setBusy(false);
    }
  }

  const alerts = batch?.rows.filter(row => row.alert).length ?? 0;
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">Use the 74 raw BCCC feature columns in the template, one transaction per row. Keep BCCC units and supply a value for every feature. Columns can be reordered. A transaction hash is optional.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" asChild><a href="/bccc-rf-template.csv" download><Download />Download model template</a></Button>
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm"><Upload size={16} />Upload CSV
        <input type="file" aria-label="Upload BCCC CSV" accept=".csv,text/csv" disabled={busy} className="max-w-56 text-xs"
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void submit(file); }} />
      </label>
    </div>
    <Textarea aria-label="BCCC feature CSV" placeholder="Or paste your CSV, including the header" rows={5}
      value={text} disabled={busy} onChange={event => change(event.target.value, true)} className="font-mono text-xs" />
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={busy || !text.trim()} onClick={() => void submit()}>{busy && <Loader2 className="animate-spin" />}Score CSV with tuned RF</Button>
      <span className="text-xs text-muted-foreground">Up to 5,000 rows · 8 MiB. The template includes two scored examples to try.</span>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {batch && <>
      <div className="grid gap-3 sm:grid-cols-3"><Stat label="Transactions scored" value={batch.rows.length} /><Stat label="Alerts" value={alerts} />
        <Stat label="Saved RF threshold" value={batch.threshold.toFixed(6)} /></div>
      <Panel title="BCCC tuned Random Forest results" action={<Button variant="outline" size="sm" onClick={() =>
        downloadFile("bccc-rf-scores.csv", toCsv(batch.rows.map(row => ({ row: row.row, hash: row.hash, score: row.score, threshold: batch.threshold, alert: row.alert }))))}><Download />Export scores</Button>}>
        <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={alertsOnly} onChange={e => setAlertsOnly(e.target.checked)} />Alerts only</label>
        <div className="max-h-96 overflow-auto"><table aria-label="RF scored CSV rows" className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-card"><tr>{["Data row", "Hash", "RF score", "Decision", "Explanation"].map(heading => <th key={heading} className="p-2">{heading}</th>)}</tr></thead>
          <tbody>{batch.rows.filter(row => !alertsOnly || row.alert).map(row => <tr key={row.row} className="border-t border-border">
            <td className="p-2">{row.row}</td><td className="max-w-56 truncate p-2 font-mono text-xs" title={row.hash ?? ""}>{row.hash ?? "—"}</td>
            <td className="p-2 font-mono">{row.score.toFixed(6)}</td><td className="p-2"><RiskBadge level={row.alert ? "medium" : "none"}>{row.alert ? "Alert" : "Below threshold"}</RiskBadge></td>
            <td><Button size="sm" variant="ghost" disabled={busy} onClick={() => void submit(undefined, row.row)}>Explain row {row.row}</Button></td>
          </tr>)}</tbody></table>
          {alertsOnly && !alerts && <p className="p-2 text-sm text-muted-foreground">No rows reached the alert threshold.</p>}
        </div>
      </Panel>
      {selected && <section aria-label={"Explanation for row " + selected.row}><p className="mb-2 text-sm font-medium">Data row {selected.row}</p><BcccExplanation explanation={selected.explanation} /></section>}
    </>}
  </div>;
}
