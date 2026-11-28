import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Download, Loader2, Upload } from "lucide-react";
import { scoreBcccBatch } from "@/lib/analysis.functions";
import { batchAnalysisKey, batchTransactionReport, bcccBatchLimit, type BcccBatchResult } from "@/lib/bccc";
import { saveBatchExplanation, saveBatchReview } from "@/lib/transaction-reviews";
import { useModuleState } from "@/lib/module-state";
import { BatchAssessment } from "./BatchAssessment";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

async function readUpload(files: File[]) {
  if (files.reduce((size, file) => size + file.size, 0) > bcccBatchLimit) throw new Error("Choose up to 8 MiB of files.");
  if (files.length > 1 && files.some(file => !/\.json$/i.test(file.name))) throw new Error("Select one CSV or a group of JSON files.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  for (const file of files) {
    const raw = decoder.decode(await file.arrayBuffer());
    if (files.length === 1) return raw;
    const trimmed = raw.trim();
    // Validate document boundaries, then join the original tokens to preserve numeric precision.
    let value: unknown;
    try { value = JSON.parse(trimmed); } catch { throw new Error(`Invalid JSON in ${file.name}.`); }
    if (Array.isArray(value)) {
      if (value.length) parts.push(trimmed.slice(1, -1));
    } else if (value && typeof value === "object") parts.push(trimmed);
    else throw new Error(`Expected a transaction object or array in ${file.name}.`);
  }
  return "[" + parts.join(",") + "]";
}

export function BcccCsvUpload() {
  const score = useServerFn(scoreBcccBatch);
  const client = useQueryClient();
  const navigate = useNavigate();
  const [savedText, saveText] = useModuleState("transactions.rfCsv.text", "");
  const [fileFormat, setFileFormat] = useModuleState<"json" | "csv" | null>("transactions.rfCsv.format", null);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? savedText;
  const [reviewId, setReviewId] = useModuleState<string | null>("transactions.rfCsv.reviewId", null);
  const [batch, setBatch] = useModuleState<BcccBatchResult | null>("transactions.rfCsv.result", null);
  const [error, setError] = useModuleState<string | null>("transactions.rfCsv.error", null);
  const [busy, setBusy] = useModuleState("transactions.rfCsv.busy", false);
  const [alertsOnly, setAlertsOnly] = useModuleState("transactions.rfCsv.alertsOnly", false);

  function change(value: string, editing = false) {
    if (editing) setFileFormat(null);
    setDraft(editing ? value : null);
    saveText(value);
    setBatch(null);
    setError(null);
    setAlertsOnly(false);
  }

  async function run(input: string, format: "csv" | "json", explainRow?: number, filename?: string) {
    const response = await score({ data: { text: input, format, ...(explainRow === undefined ? {} : { explainRow }) } });
    if (!response.result) throw new Error(response.error || "Could not score these transactions.");
    if (explainRow === undefined) {
      const id = "batch:" + crypto.randomUUID();
      setReviewId(id);
      void saveBatchReview(id, response.result, filename);
      setBatch(response.result);
    } else {
      const result = response.result.rows[0];
      const original = batch?.rows.find(row => row.row === explainRow);
      if (!batch || !reviewId || !result || result.row !== explainRow || !original
        || result.hash !== original.hash || result.alert !== original.alert
        || Math.abs(result.score - original.score) > 1e-8
        || response.result.threshold !== batch.threshold
        || response.result.featureCount !== batch.featureCount || response.result.source !== batch.source) {
        throw new Error("The row no longer matches the batch assessment. Score the batch again.");
      }
      const report = batchTransactionReport(batch, { ...original, explanation: result.explanation });
      if (!report) throw new Error("Could not load the analysis for the selected row.");
      client.setQueryData(batchAnalysisKey(reviewId, explainRow), report);
      await saveBatchExplanation(reviewId, result);
      await navigate({ to: "/transactions", search: { batch: reviewId, row: explainRow } });
    }
  }

  async function submit(files?: File[], explainRow?: number) {
    if (busy) return;
    setBusy(true);
    setError(null);
    if (explainRow === undefined) setBatch(null);
    try {
      if (reviewId && explainRow !== undefined && client.getQueryData(batchAnalysisKey(reviewId, explainRow))) {
        await navigate({ to: "/transactions", search: { batch: reviewId, row: explainRow } });
        return;
      }
      let input = text;
      let format = fileFormat;
      if (files?.length) {
        change("");
        input = await readUpload(files);
        format = /\.json$/i.test(files[0]!.name) ? "json" : /\.csv$/i.test(files[0]!.name) ? "csv" : null;
        setFileFormat(format);
        change(input);
      }
      if (new TextEncoder().encode(input).length > bcccBatchLimit) throw new Error("Choose up to 8 MiB of transaction data.");
      const filename = files?.length === 1 ? files[0]?.name : files?.length ? files.length + " JSON files" : undefined;
      await run(input, format ?? (/^[{\[]/.test(input.trimStart()) ? "json" : "csv"), explainRow, filename);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to read or score the transactions.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">Use the CSV template or JSON example to match the required transaction fields and units. Upload one CSV, one or more JSON files, or paste the data below. A transaction hash is optional.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" asChild><a href="/bccc-rf-template.csv" download><Download />Download CSV template</a></Button>
      <Button variant="outline" asChild><a href="/Chainsight-BCCC-40-mixed.json" download><Download />Download 40-row JSON example</a></Button>
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm"><Upload size={16} />Upload files
        <input type="file" aria-label="Upload CSV or JSON" multiple accept=".csv,.json,text/csv,application/json" disabled={busy} className="max-w-56 text-xs"
          onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ""; if (files.length) void submit(files); }} />
      </label>
    </div>
    <Textarea aria-label="Transaction data" placeholder="Paste a CSV with its header or a JSON transaction or array" rows={5}
      value={text} disabled={busy} onChange={event => change(event.target.value, true)} className="font-mono text-xs" />
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={busy || !text.trim()} onClick={() => void submit()}>{busy && <Loader2 className="animate-spin" />}Score with tuned RF</Button>
      <span className="text-xs text-muted-foreground">Up to 5,000 rows · 8 MiB. CSV and JSON use the same saved RF threshold.</span>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {batch && <>
      <BatchAssessment batch={batch} alertsOnly={alertsOnly} setAlertsOnly={setAlertsOnly} canAnalyze busy={busy}
        onAnalyze={(row) => void submit(undefined, row)} />
    </>}
  </div>;
}
