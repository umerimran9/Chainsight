import { bcccRiskSignals } from "./bccc-explanation";
import { diveLabel } from "./dive";
import { amlTransferKey, type TransactionReview } from "./transaction-reviews";

export function reviewType(review: TransactionReview) {
  if (review.kind === "transaction") return review.score ? "Transaction risk assessment" : "Etherscan receipt";
  if (review.kind === "aml") return "AML investigation";
  if (review.kind === "contract") return "Smart contract scan";
  return review.result.source === "bccc_json" ? "JSON batch" : "CSV batch";
}

export function reviewTitle(review: TransactionReview) {
  if (review.kind === "batch") return review.filename || reviewType(review);
  if (review.kind === "contract") return review.filename || "Contract " + review.report.contract_id;
  return review.hash;
}

export const verdictLabels = { flagged: "Flagged", clear: "Below threshold / not flagged", unscored: "Unscored" };

export function reviewVerdict(review: TransactionReview): keyof typeof verdictLabels {
  if (review.kind === "transaction") return review.score ? (review.score.alert ? "flagged" : "clear") : "unscored";
  if (review.kind === "aml") {
    if (!review.score) return "unscored";
    return review.score.predictions.some(row => row.pred_label === 1) ? "flagged" : "clear";
  }
  if (review.kind === "contract") return review.report.potentially_vulnerable ? "flagged" : "clear";
  return review.result.rows.some(row => row.alert) ? "flagged" : "clear";
}

export function reviewSummary(review: TransactionReview) {
  if (review.kind === "transaction") {
    if (!review.score) return "Receipt saved";
    return review.score.alert ? "Alert" : "Below threshold";
  }
  if (review.kind === "batch") {
    const alerts = review.result.rows.filter(row => row.alert).length;
    return `${review.result.rows.length.toLocaleString()} scored · ${alerts.toLocaleString()} ${alerts === 1 ? "alert" : "alerts"}`;
  }
  if (review.kind === "contract") {
    const flagged = review.report.predictions.filter(row => row.detected).length;
    return flagged + " of " + review.report.predictions.length + " checks flagged";
  }
  const count = review.reports.length;
  const flagged = review.score?.predictions.filter(row => row.pred_label === 1).length;
  return [
    flagged === undefined ? null : flagged ? `${flagged} flagged` : "No flagged transfers",
    review.evidence.length ? "Transfer evidence saved" : null,
    count ? `${count} ${count === 1 ? "report" : "reports"}` : null,
  ].filter(Boolean).join(" · ");
}

function highest<Row>(rows: readonly Row[], score: (row: Row) => number) {
  return rows.reduce<Row | undefined>((best, row) => best === undefined || score(row) > score(best) ? row : best, undefined);
}

export function reviewScoreContext(review: TransactionReview) {
  if (review.kind === "contract") {
    const row = highest(review.report.predictions, row => row.hybrid_probability);
    return {
      score: row?.hybrid_probability,
      threshold: row?.threshold,
      model: review.report.model,
      scope: row ? "Highest-scored check " + diveLabel(row.label) : "Smart contract scan",
      signalTitle: "Flagged checks",
      signals: review.report.predictions.filter(item => item.detected).map(item =>
        diveLabel(item.label) + " (" + formatReviewScore(item.hybrid_probability) + " / " + formatReviewScore(item.threshold) + ")"),
      noSignals: "No checks met their alert thresholds.",
    };
  }
  if (review.kind === "aml") {
    const row = highest(review.score?.predictions ?? [], row => row.prob_1);
    const report = row && review.reports.find(({ transfer }) => amlTransferKey(transfer) === amlTransferKey(row))?.report;
    const analysis = report?.analysis;
    return {
      score: row?.prob_1,
      threshold: undefined,
      model: "Bybit GraphSAGE",
      scope: row ? "Highest-scored AML transfer " + row.edge_id + " (" + row.day + " day)" : "AML investigation",
      signalTitle: "Saved AML findings",
      signals: analysis ? [analysis.summary, ...analysis.potential_red_flags, ...analysis.observations].map(finding => finding.title + " — " + finding.description) : [],
      noSignals: "No written findings are saved for this transfer.",
    };
  }

  const row = review.kind === "batch" ? highest(review.result.rows, row => row.score) : undefined;
  const score = review.kind === "transaction" ? review.score : undefined;
  const explanation = (row ?? score)?.explanation;
  return {
    score: (row ?? score)?.score,
    threshold: review.kind === "batch" ? review.result.threshold : score?.threshold,
    model: row || score ? "BCCC tuned Random Forest" : undefined,
    scope: row ? "Highest-scored batch row " + row.row : "Ethereum transaction",
    signalTitle: "Key risk signals",
    signals: explanation ? bcccRiskSignals(explanation).map(signal => signal.label + " (" + signal.impact + ")") : [],
    noSignals: explanation ? "No individual signals are available." : "No score explanation is saved.",
  };
}

export function reviewRiskScore(review: TransactionReview) {
  if (review.kind === "batch") return highest(review.result.rows, row => row.score)?.score;
  if (review.kind === "aml") return highest(review.score?.predictions ?? [], row => row.prob_1)?.prob_1;
  if (review.kind === "contract") return highest(review.report.predictions, row => row.hybrid_probability)?.hybrid_probability;
  return review.score?.score;
}

export function formatReviewScore(value: number | undefined) {
  return value === undefined ? "Unavailable" : value.toFixed(6);
}

export function reviewDate(stamp: number) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(stamp);
}
