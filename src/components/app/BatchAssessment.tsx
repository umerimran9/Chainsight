import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BcccBatchResult } from "@/lib/bccc";
import { toCsv } from "@/lib/csv";
import { downloadFile, Panel, RiskBadge, Stat } from "./ui-bits";

export function BatchAssessment({ batch, alertsOnly, setAlertsOnly, onAnalyze, canAnalyze = false, busy = false }: {
  batch: BcccBatchResult;
  alertsOnly: boolean;
  setAlertsOnly: (value: boolean) => void;
  onAnalyze?: (row: number) => void;
  canAnalyze?: boolean;
  busy?: boolean;
}) {
  const alerts = batch.rows.filter(row => row.alert).length;
  return <>
      <div className="grid gap-3 sm:grid-cols-3"><Stat label="Transactions scored" value={batch.rows.length} /><Stat label="Alerts" value={alerts} />
        <Stat label="Saved RF threshold" value={batch.threshold.toFixed(6)} /></div>
      <Panel title="Batch security assessment" action={<Button variant="outline" size="sm" onClick={() =>
        downloadFile("transaction-risk-scores.csv", toCsv(batch.rows.map(row => ({ row: row.row, hash: row.hash, score: row.score, threshold: batch.threshold, alert: row.alert }))))}><Download />Export scores</Button>}>
        <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={alertsOnly} onChange={e => setAlertsOnly(e.target.checked)} />Alerts only</label>
        <div className="max-h-96 overflow-auto"><table aria-label="Transaction risk results" className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-card"><tr>{["Data row", "Hash", "Risk score", "Decision", "Analysis"].map(heading => <th key={heading} className="p-2">{heading}</th>)}</tr></thead>
          <tbody>{batch.rows.filter(row => !alertsOnly || row.alert).map(row => <tr key={row.row} className="border-t border-border">
            <td className="p-2">{row.row}</td><td className="max-w-56 truncate p-2 font-mono text-xs" title={row.hash ?? ""}>{row.hash ?? "—"}</td>
            <td className="p-2 font-mono">{row.score.toFixed(6)}</td><td className="p-2"><RiskBadge level={row.alert ? "medium" : "none"}>{row.alert ? "Alert" : "Below threshold"}</RiskBadge></td>
            <td>{onAnalyze && (canAnalyze || row.explanation) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAnalyze(row.row)}>Analyze row {row.row}</Button>}</td>
          </tr>)}</tbody></table>
          {alertsOnly && !alerts && <p className="p-2 text-sm text-muted-foreground">No rows reached the alert threshold.</p>}
        </div>
      </Panel>
  </>;
}
