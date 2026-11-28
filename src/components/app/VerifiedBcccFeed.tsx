import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect } from "react";
import { executionLabel, LiveScoreBadge, LiveTransactionInspector } from "./LiveTransactionInspector";
import { Stat } from "./ui-bits";
import { Button } from "@/components/ui/button";
import { nextVerifiedBcccTransaction } from "@/lib/analysis.functions";
import { ReplayCharts } from "./BcccReplayDashboard";
import { saveTransactionReview } from "@/lib/transaction-reviews";
import type { LiveWatchRow } from "@/lib/live-watch";
import { useModuleState } from "@/lib/module-state";
import { shortAddr } from "@/lib/types";

const RECENT_ROWS = 60;
const ROW_INTERVAL_MS = 2000;
type VerifiedRow = LiveWatchRow & { sequence: number };
type Replay = {
  rows: VerifiedRow[];
  cursor: number;
  total: number | null;
  scored: number;
  alerts: number;
  failures: number;
  error: string | null;
  canSkip: boolean;
};
const initial: Replay = { rows: [], cursor: 0, total: null, scored: 0, alerts: 0, failures: 0, error: null, canSkip: false };

export function VerifiedBcccFeed() {
  const advance = useServerFn(nextVerifiedBcccTransaction);
  const [replay, setReplay] = useModuleState("transactions.verifiedReplay.full", initial);
  const [selected, setSelected] = useModuleState<LiveWatchRow | null>("transactions.verifiedReplay.full.selection", null);
  const [alertsOnly, setAlertsOnly] = useModuleState("transactions.verifiedReplay.alertsOnly", false);
  const { rows, error, cursor, total, scored, alerts, canSkip, failures = 0 } = replay;
  const finished = total !== null && cursor >= total;
  const skipped = cursor - scored;
  const chartRows = rows.flatMap(row => row.assessment.status === "scored"
    ? [{ sequence: row.sequence, score: row.assessment.score.score, threshold: row.assessment.score.threshold }]
    : []);

  useEffect(() => {
    if (finished) return;
    const delay = failures ? Math.min(30_000, 3000 * 2 ** Math.min(failures - 1, 4)) : cursor ? ROW_INTERVAL_MS : 0;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await advance({ data: { cursor } });
        if (!active) return;
        const { row, error: nextError, canSkip: maySkip } = response;
        setReplay(previous => {
          if (previous.cursor !== cursor) return previous;
          const total = response.total ?? previous.total;
          if (!row) {
            return { ...previous, total, failures: nextError ? failures + 1 : 0, error: nextError, canSkip: maySkip };
          }
          const hasScore = row.assessment.status === "scored";
          const isAlert = row.assessment.status === "scored" && row.assessment.score.alert;
          return {
            rows: [{ ...row, sequence: cursor + 1 }, ...previous.rows].slice(0, RECENT_ROWS),
            cursor: cursor + 1, total, scored: previous.scored + Number(hasScore),
            alerts: previous.alerts + Number(isAlert), failures: 0,
            error: null, canSkip: false,
          };
        });
      } catch {
        if (!active) return;
        setReplay(previous => previous.cursor === cursor ? {
          ...previous, failures: failures + 1, canSkip: false, error: "Could not load this transaction.",
        } : previous);
      }
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [advance, cursor, failures, finished, setReplay]);

  const displayedRows = alertsOnly ? rows.filter(row => row.assessment.status === "scored" && row.assessment.score.alert) : rows;

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{error} Retrying automatically.</p>
          {canSkip && (
            <Button variant="outline" size="sm" onClick={() => setReplay(previous => ({
              ...previous, cursor: previous.cursor + 1, failures: 0, error: null, canSkip: false,
            }))}>Skip this transaction</Button>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Replay progress" value={cursor.toLocaleString()} />
        <Stat label="Transactions scored" value={scored} {...(skipped ? { hint: skipped.toLocaleString() + " unscored" } : {})} />
        <Stat label="Alerts" value={alerts} />
        <Stat label="Below threshold" value={scored - alerts} />
      </div>

      <ReplayCharts rows={chartRows} alerts={alerts} count={scored} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={alertsOnly} onChange={event => setAlertsOnly(event.target.checked)} /> Alerts only
      </label>
      <div className="max-h-[32rem] overflow-auto rounded-md border border-border">
        <table aria-label="Etherscan-verified transactions" className="w-full min-w-[42rem] text-left text-sm">
          <thead className="sticky top-0 z-20 bg-card text-xs text-muted-foreground">
            <tr className="border-b border-border">
              {["Sequence", "Transaction", "Block", "Execution", "Risk score", "Alert threshold", "Decision", "Receipt"].map(label => (
                <th key={label} scope="col" className="px-3 py-2.5 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {displayedRows.map(row => {
              const score = row.assessment.status === "scored" ? row.assessment.score : null;
              return (
                <tr key={row.sequence} className="group relative border-b border-border/60 last:border-0 hover:bg-muted">
                  <td className="px-3 py-2.5 font-mono">{row.sequence}</td>
                  <td className="px-3 py-2.5 font-mono">
                    {score ? (
                      <Link to="/transactions/$hash" params={{ hash: row.hash }}
                        aria-label={"Open transaction analysis for " + row.hash}
                        onClick={() => void saveTransactionReview(row.hash, { score, evidence: row.assessment.evidence })}
                        className="text-primary underline-offset-4 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring group-hover:underline">
                        {shortAddr(row.hash)}
                      </Link>
                    ) : <span>{shortAddr(row.hash)}</span>}
                  </td>
                  <td className="px-3 py-2.5 font-mono">{row.position.blockNumber.toLocaleString()}</td>
                  <td className="px-3 py-2.5">{executionLabel(row)}</td>
                  <td className="px-3 py-2.5 font-mono">{score?.score.toFixed(6) ?? "—"}</td>
                  <td className="px-3 py-2.5 font-mono">{score?.threshold.toFixed(6) ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2.5"><LiveScoreBadge row={row} /></td>
                  <td className="px-3 py-2.5">
                    <button type="button" className="relative z-10 text-primary underline-offset-4 hover:underline"
                      aria-label={"Inspect Etherscan receipt for " + row.hash} onClick={() => {
                        setSelected(row);
                        void saveTransactionReview(row.hash, { evidence: row.assessment.evidence, ...(score && { score }) });
                      }}>Receipt</button>
                  </td>
                </tr>
              );
            })}
            {!displayedRows.length && (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">{alertsOnly ? "No alerts in the latest transactions." : "Verified transactions will appear here as they are scored."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <LiveTransactionInspector row={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
