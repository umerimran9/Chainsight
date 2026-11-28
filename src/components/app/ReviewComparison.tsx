import { formatReviewScore, reviewScoreContext, reviewTitle, reviewType, reviewVerdict, verdictLabels } from "@/lib/review-details";
import type { TransactionReview } from "@/lib/transaction-reviews";
import { Panel } from "./ui-bits";
import { Button } from "@/components/ui/button";

export function ReviewComparison({ reviews, onClose }: { reviews: [TransactionReview, TransactionReview]; onClose: () => void }) {
  const columns = reviews.map(review => ({ review, score: reviewScoreContext(review) }));
  const rows = [
    { label: "Model", values: columns.map(({ score }) => score.model ?? "Unavailable") },
    { label: "Score applies to", values: columns.map(({ score }) => score.scope) },
    { label: "Review verdict", values: columns.map(({ review }) => verdictLabels[reviewVerdict(review)]) },
    { label: "Risk score", values: columns.map(({ score }) => formatReviewScore(score.score)) },
    { label: "Alert threshold", values: columns.map(({ score }) => formatReviewScore(score.threshold)) },
  ];

  return (
    <Panel title="Review comparison" action={<Button type="button" size="sm" variant="outline" onClick={onClose}>Close comparison</Button>}>
      <p className="mb-3 text-sm text-muted-foreground">Scores and thresholds are defined by each model. Reviews with several scores show their highest-scored check, row, or transfer.</p>
      <div role="region" aria-label="Side-by-side review comparison" tabIndex={0} className="overflow-x-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <table className="w-full min-w-[38rem] table-fixed text-left text-sm">
          <thead className="bg-muted/40">
            <tr>
              <th className="w-32 p-3" scope="col">Metric</th>
              {columns.map(({ review }) => <th key={review.id} className="p-3 align-top" scope="col">
                <p className="mb-1">{reviewType(review)}</p>
                <p className="break-all font-mono font-normal text-muted-foreground">{reviewTitle(review)}</p>
              </th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, values }) => <tr key={label} className="border-t border-border">
              <th scope="row" className="p-3 font-medium">{label}</th>
              {values.map((value, index) => <td className="p-3" key={reviews[index]!.id}>{value}</td>)}
            </tr>)}
            <tr className="border-t border-border">
              <th className="p-3 align-top font-medium" scope="row">Signals and findings</th>
              {columns.map(({ review, score }) => <td className="p-3 align-top" key={review.id}>
                <p className="mb-1 font-medium">{score.signalTitle}</p>
                {score.signals.length ? <ul className="list-disc space-y-1 pl-4">{score.signals.map((signal, index) => <li key={index}>{signal}</li>)}</ul>
                  : <p className="text-muted-foreground">{score.noSignals}</p>}
              </td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
