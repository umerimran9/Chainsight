import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { FileText, Loader2 } from "lucide-react";
import { GeminiReport } from "@/components/app/GeminiReport";
import { AmlEvidencePanel } from "@/components/app/AmlEvidencePanel";
import { PageHeader, Panel, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generateAmlReport, getAmlEvidence, scoreAml } from "@/lib/analysis.functions";
import { bybitQuery, type BybitReport, type BybitScore, type BybitTransferQuery } from "@/lib/bybit";
import { amlTransferKey, readTransactionReview, saveAmlReview } from "@/lib/transaction-reviews";
import { useModuleState } from "@/lib/module-state";
import { amlDemoGroups, type AmlDemo } from "@/lib/aml-demos";

export const Route = createFileRoute("/aml")({
  head: () => ({ meta: [
    { title: "AML Investigation — Chainsight" },
    { name: "description", content: "Find linked Ethereum transfers and investigate suspicious fund flows." },
  ] }),
  component: AmlPage,
});

type AmlResult = BybitScore & { query: string; demoTransfer?: BybitTransferQuery };

function AmlPage() {
  const score = useServerFn(scoreAml);
  const [query, setQuery] = useModuleState("aml.query", "");
  const [result, setResult] = useModuleState<AmlResult | null>("aml.result", null);
  const [error, setError] = useModuleState<string | null>("aml.error", null);
  const [pending, setPending] = useModuleState("aml.pending", false);
  const [demoId, setDemoId] = useModuleState("aml.demo", "");
  const demo = Object.values(amlDemoGroups).flat().find(item => item.transfer.edge_id === demoId);

  async function analyze(hash: string, demo?: AmlDemo) {
    if (pending) return;
    const parsed = bybitQuery.safeParse({ query: hash });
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
      if (response.result) {
        void saveAmlReview(parsed.data.query, { score: response.result });
        setResult({ ...response.result, query: parsed.data.query, ...(demo ? { demoTransfer: demo.transfer } : {}) });
      }
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void analyze(query);
  }

  function runDemo() {
    if (pending || !demo) return;
    setQuery(demo.transfer.query);
    void analyze(demo.transfer.query, demo);
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 3" title="AML investigation" description="Trace how funds moved across addresses and review transfers flagged for investigation."
        right={result && <Button variant="outline" asChild><Link to="/reviews" search={{ review: "aml:" + result.query }}>Open saved AML review</Link></Button>} />
      <Panel className="mb-6">
        <label htmlFor="aml-transaction-hash" className="mb-2 block text-sm font-medium">Ethereum transaction hash</label>
        <form className="flex flex-wrap gap-3" onSubmit={submit}>
          <Input id="aml-transaction-hash" className="min-w-52 flex-1 font-mono" value={query} onChange={(event) => setQuery(event.target.value)} disabled={pending} placeholder="0x…" autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <Button type="submit" disabled={pending || !query.trim()}>{pending && <Loader2 className="animate-spin" />}{pending ? "Analyzing transaction…" : "Analyze transaction"}</Button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">Analysis is available for supported Ethereum transactions.</p>
        <div className="mt-4 space-y-2 border-t border-border pt-4">
          <label htmlFor="aml-demo" className="block text-sm font-medium">Try an AML demo</label>
          <div className="flex flex-wrap items-center gap-2">
            <select id="aml-demo" value={demoId} onChange={event => setDemoId(event.target.value)} disabled={pending}
              className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="">Choose an example</option>
              {Object.entries(amlDemoGroups).map(([group, demos]) => (
                <optgroup key={group} label={group}>
                  {demos.map(item => <option key={item.transfer.edge_id} value={item.transfer.edge_id}>{item.name}</option>)}
                </optgroup>
              ))}
            </select>
            <Button type="button" variant="outline" onClick={runDemo} disabled={pending || !demo}>Run demo</Button>
          </div>
          {demo && <p className="text-xs text-muted-foreground">{demo.description}</p>}
        </div>
        {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
      </Panel>
      {result && <Predictions key={result.query} {...result} />}
    </div>
  );
}

function Predictions({ query, predictions, gemini_available, demoTransfer }: AmlResult) {
  const selectionKey = "aml.selected:" + query + (demoTransfer ? ":" + demoTransfer.day + ":" + demoTransfer.edge_id : "");
  const [savedSelection, setSelected] = useModuleState<BybitTransferQuery | null>(selectionKey, null);
  const match = predictions.find(row => row.day === savedSelection?.day && row.edge_id === savedSelection.edge_id);
  const demoMatch = predictions.find(row => row.day === demoTransfer?.day && row.edge_id === demoTransfer.edge_id);
  const first = match ?? demoMatch ?? predictions.find(row => row.pred_label === 1) ?? predictions[0];
  const selected = { query, day: first.day, edge_id: first.edge_id };
  return <>
    <Panel className="mb-6" title="Transfer risk assessment">
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr><th className="py-2">Transfer ID</th><th>Type</th><th>Verdict</th><th>Risk score</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{predictions.map(row => {
            const transfer = { query, day: row.day, edge_id: row.edge_id };
            const isSelected = selected.day === row.day && selected.edge_id === row.edge_id;
            const select = () => setSelected(transfer);
            return (
              <tr key={row.day + ":" + row.edge_id} data-selected={isSelected} className="border-t border-border data-[selected=true]:bg-muted/35">
                <td className="py-2 font-mono">
                  <button type="button" aria-pressed={isSelected} aria-label={"Inspect transfer " + row.edge_id}
                    className="text-primary underline-offset-4 hover:underline" onClick={select}>{row.edge_id}</button>
                </td>
                <td>{row.transaction_type.replaceAll("_", " ")}</td>
                <td><RiskBadge level={row.pred_label ? "high" : "none"}>{row.pred_label ? "Flagged for review" : "Not flagged"}</RiskBadge></td>
                <td className="font-mono">{(100 * row.prob_1).toPrecision(5)}%</td>
                <td className="text-right"><ReportAction transfer={transfer} available={gemini_available} onSelect={select} /></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Use the risk score to prioritize review and check the linked transfers before drawing conclusions.</p>
      {!gemini_available && <p className="mt-2 text-xs text-muted-foreground">Gemini reports are currently unavailable.</p>}
    </Panel>
    <Investigation key={caseKeyFor(selected)} transfer={selected} prediction={first} geminiAvailable={gemini_available} />
  </>;
}

function caseKeyFor(transfer: BybitTransferQuery) {
  return ["aml.case", transfer.query, transfer.day, transfer.edge_id].join(":");
}

function useTransferReport(transfer: BybitTransferQuery) {
  const fetchReport = useServerFn(generateAmlReport);
  const queryClient = useQueryClient();
  const caseKey = caseKeyFor(transfer);
  const [report, setReport] = useModuleState<BybitReport | null>(caseKey + ":report", null);
  const [reportError, setError] = useModuleState<string | null>(caseKey + ":error", null);
  const [pending, setPending] = useModuleState(caseKey + ":pending", false);

  async function generateReport() {
    if (pending) return null;
    setError(null);
    setPending(true);
    try {
      const response = await queryClient.fetchQuery({
        queryKey: ["bybit-report", transfer.query, transfer.day, transfer.edge_id],
        queryFn: () => fetchReport({ data: transfer }),
        retry: false,
      });
      setError(response.error);
      if (response.result) {
        setReport(response.result);
        void saveAmlReview(transfer.query, { transfer, report: response.result });
      }
      return response.result;
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
      return null;
    } finally {
      setPending(false);
    }
  }

  return { report, setReport, reportError, pending, generateReport };
}

function ReportAction({ transfer, available, onSelect }: { transfer: BybitTransferQuery; available: boolean; onSelect: () => void }) {
  const { generateReport, pending } = useTransferReport(transfer);

  return <Button size="sm" className="whitespace-nowrap" disabled={!available || pending} aria-busy={pending}
    aria-label={"Generate Gemini report for transfer " + transfer.edge_id} onClick={() => { onSelect(); void generateReport(); }}>
    {pending && <Loader2 aria-hidden="true" className="animate-spin" />}
    {pending ? "Generating report…" : "Generate Gemini report"}
  </Button>;
}

function Investigation({ transfer, prediction, geminiAvailable }: {
  transfer: BybitTransferQuery; prediction: BybitScore["predictions"][number]; geminiAvailable: boolean;
}) {
  const fetchEvidence = useServerFn(getAmlEvidence);
  const caseKey = caseKeyFor(transfer);
  const { report, setReport, reportError, pending, generateReport } = useTransferReport(transfer);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const investigation = useQuery({
    queryKey: ["bybit-evidence", "asset-movement", transfer.query, transfer.day, transfer.edge_id],
    queryFn: async () => {
      const response = await fetchEvidence({ data: transfer });
      if (response.result) void saveAmlReview(transfer.query, { transfer, evidence: response.result });
      return response;
    },
    staleTime: (query) => query.state.data?.result ? Infinity : 0,
    gcTime: Infinity,
    retry: false,
  });
  const evidence = investigation.data?.result;
  const evidenceError = investigation.data?.error ?? (investigation.isError ? "Could not load evidence from Chainsight." : null);

  async function exportPdf() {
    if (!evidence || exporting || pending) return;
    setExporting(true);
    setExportError(null);
    try {
      let narrative = report;
      if (!narrative) {
        const saved = await readTransactionReview("aml:" + transfer.query).catch(() => undefined);
        narrative = saved?.kind === "aml"
          ? saved.reports.find(item => amlTransferKey(item.transfer) === amlTransferKey(transfer))?.report ?? null
          : null;
        if (narrative) setReport(narrative);
      }
      if (!narrative && geminiAvailable) narrative = await generateReport();
      const { downloadAmlInvestigation } = await import("@/lib/transaction-review-pdf");
      await downloadAmlInvestigation({ transfer, prediction, evidence, report: narrative });
    } catch {
      setExportError("Could not prepare the AML PDF. Try again.");
    } finally {
      setExporting(false);
    }
  }

  return <>
    {(evidenceError || reportError || exportError || investigation.isFetching) && (
      <div className="mb-6 space-y-2 text-sm">
        {evidenceError && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-destructive" role="alert">{evidenceError}</p>
            <Button size="sm" variant="outline" onClick={() => void investigation.refetch()} disabled={investigation.isFetching}>Retry evidence lookup</Button>
          </div>
        )}
        {investigation.isFetching && <p className="text-muted-foreground" role="status">Loading evidence…</p>}
        {exportError && <p className="text-destructive" role="alert">{exportError}</p>}
        {reportError && <p className="text-destructive" role="alert">{reportError}</p>}
      </div>
    )}
    {report && <GeminiReport report={report} />}
    {evidence && <AmlEvidencePanel evidence={evidence} caseKey={caseKey} flagged={prediction.pred_label === 1}
      reportAction={<Button size="sm" disabled={exporting || pending} onClick={() => void exportPdf()}>
        {exporting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileText aria-hidden="true" />}
        {exporting ? "Preparing AML PDF..." : "Download AML PDF"}
      </Button>} />}
  </>;
}
