import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AmlEvidencePanel } from "@/components/app/AmlEvidencePanel";
import { GeminiReport } from "@/components/app/GeminiReport";
import { Panel, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { getAmlEvidence } from "@/lib/analysis.functions";
import type { BybitTransferQuery } from "@/lib/bybit";
import { amlTransferKey, saveAmlReview, type TransactionReview } from "@/lib/transaction-reviews";

type AmlReview = Extract<TransactionReview, { kind: "aml" }>;

export function SavedAmlReview({ review }: { review: AmlReview }) {
  const [selected, select] = useState<string>();
  const predictions = review.score?.predictions ?? [];
  const transfers = new Map<string, BybitTransferQuery>();
  for (const { day, edge_id } of predictions) {
    transfers.set(amlTransferKey({ day, edge_id }), { query: review.hash, day, edge_id });
  }
  for (const { transfer } of [...review.reports, ...review.evidence]) {
    transfers.set(amlTransferKey(transfer), transfer);
  }
  const initial = review.evidence[0]?.transfer ?? review.reports[0]?.transfer ?? predictions.find(row => row.pred_label === 1) ?? predictions[0];
  const selectedKey = selected ?? (initial ? amlTransferKey(initial) : "");
  const transfer = transfers.get(selectedKey);
  const prediction = predictions.find(row => amlTransferKey(row) === selectedKey);
  const report = review.reports.find(entry => amlTransferKey(entry.transfer) === selectedKey)?.report;
  const evidence = review.evidence.find(entry => amlTransferKey(entry.transfer) === selectedKey)?.evidence;

  return <>
    {predictions.length > 0 && <Panel title="Transfer risk assessment">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[26rem] text-left text-sm">
          <thead className="text-muted-foreground"><tr>{["Transfer ID", "Type", "Verdict", "Risk score"].map(label => <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
          <tbody>{predictions.map(row => <tr key={amlTransferKey(row)} className="border-t border-border">
            <td className="p-2 font-mono">{row.edge_id}</td>
            <td className="p-2">{row.transaction_type.replaceAll("_", " ")}</td>
            <td className="p-2"><RiskBadge level={row.pred_label ? "high" : "none"}>{row.pred_label ? "Flagged for review" : "Not flagged"}</RiskBadge></td>
            <td className="p-2 font-mono">{(row.prob_1 * 100).toPrecision(5)}%</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>}
    {transfer && <>
      <Panel>
        <label htmlFor="saved-aml-transfer" className="mb-2 block text-sm font-medium">Investigation transfer</label>
        <select id="saved-aml-transfer" value={selectedKey} onChange={event => select(event.target.value)}
          className="h-9 max-w-full rounded-md border border-input bg-background px-3 text-sm">
          {[...transfers].map(([key, item]) => <option key={key} value={key}>
            Transfer {item.edge_id} · {item.day} day
          </option>)}
        </select>
      </Panel>
      {report && <GeminiReport report={report} linkEvidence={Boolean(evidence)} />}
      {evidence ? <AmlEvidencePanel key={selectedKey} evidence={evidence} caseKey={"review:" + review.id + ":" + selectedKey}
        flagged={prediction && prediction.pred_label === 1} />
        : <LoadSavedEvidence key={selectedKey} transfer={transfer} />}
    </>}
  </>;
}

function LoadSavedEvidence({ transfer }: { transfer: BybitTransferQuery }) {
  const getEvidence = useServerFn(getAmlEvidence);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function load() {
    setBusy(true);
    setError(undefined);
    try {
      const response = await getEvidence({ data: transfer });
      if (!response.result) {
        setError(response.error ?? "Could not load the transfer evidence.");
        return;
      }
      const saved = await saveAmlReview(transfer.query, { transfer, evidence: response.result });
      if (!saved) setError("Could not save the transfer evidence.");
    } catch {
      setError("Could not load the transfer evidence.");
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Transfer evidence">
    <p className="mb-3 text-sm text-muted-foreground">Load the linked transfers and fund flows for this case.</p>
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}>
      {busy ? "Loading evidence…" : "Load transfer evidence"}
    </Button>
    {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  </Panel>;
}
