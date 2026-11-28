import { Link, createFileRoute } from "@tanstack/react-router";
import { Download, FileText, FolderOpen, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BatchAssessment } from "@/components/app/BatchAssessment";
import { ReviewList } from "@/components/app/ReviewList";
import { ReviewPinButton, ReviewWorkflowPanel } from "@/components/app/ReviewWorkflow";
import { ContractReview } from "@/components/app/ContractReview";
import { SavedAmlReview } from "@/components/app/SavedAmlReview";
import { TransactionEvidence } from "@/components/app/TransactionEvidence";
import { TransactionReport } from "@/components/app/TransactionReport";
import { PageHeader, Panel, downloadFile } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { reviewDate, reviewTitle, reviewType } from "@/lib/review-details";
import { readTransactionReviews, removeTransactionReview, reviewsChanged, type TransactionReview } from "@/lib/transaction-reviews";

export const Route = createFileRoute("/reviews")({
  validateSearch: (search: Record<string, unknown>) => ({
    review: typeof search["review"] === "string" ? search["review"] : undefined,
  }),
  head: () => ({ meta: [{ title: "Analysis Reviews — Chainsight" }] }),
  component: ReviewsPage,
});

function ReviewsPage() {
  const { review: selectedId } = Route.useSearch();
  const [reviews, setReviews] = useState<TransactionReview[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let version = 0;
    const refresh = () => {
      const current = ++version;
      void readTransactionReviews().then(
        result => {
          if (current !== version) return;
          setReviews(result);
          setError(false);
        },
        () => { if (current === version) setError(true); },
      );
    };
    refresh();
    window.addEventListener(reviewsChanged, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      version++;
      window.removeEventListener(reviewsChanged, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const selected = reviews?.find(review => review.id === selectedId);
  function applyWorkflow(next: TransactionReview) {
    setReviews(previous => previous?.map(review => review.id === next.id
      && (review.workflow.updatedAt ?? 0) <= (next.workflow.updatedAt ?? 0)
      ? { ...review, workflow: next.workflow }
      : review) ?? null);
  }
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Analyst workbench" title="Analysis Reviews"
        description="Reopen transaction assessments, smart contract scans, and AML investigations saved in this browser." />
      {selectedId && <Button asChild variant="outline" size="sm" className="mb-4">
        <Link to="/reviews" search={{ review: undefined }}>All reviews</Link>
      </Button>}
      {error ? <Panel><p role="alert" className="text-sm text-destructive">Could not load reviews from browser storage.</p></Panel>
        : !reviews ? <p role="status" className="text-sm text-muted-foreground">Loading saved reviews…</p>
        : selected ? <SavedReview key={selected.id} review={selected} onUpdated={applyWorkflow} />
        : selectedId ? <Panel><p role="status">This review isn’t available in this browser.</p></Panel>
        : !reviews.length ? <Panel>
          <FolderOpen aria-hidden="true" className="mb-3 h-6 w-6 text-muted-foreground" />
          <h2 className="font-sans text-base font-semibold">No saved reviews yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">Assess a transaction, scan a smart contract, or run an AML investigation to save a review.</p>
          <Button asChild variant="outline" size="sm" className="mt-4"><Link to="/transactions">Open transactions</Link></Button>
        </Panel>
        : <ReviewList reviews={reviews} onUpdated={applyWorkflow} />}
    </div>
  );
}

function SavedReview({ review, onUpdated }: { review: TransactionReview; onUpdated: (review: TransactionReview) => void }) {
  const navigate = Route.useNavigate();
  const [alertsOnly, setAlertsOnly] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [exporting, setExporting] = useState(false);

  async function exportPdf() {
    setExporting(true);
    try {
      const { downloadTransactionReview } = await import("@/lib/transaction-review-pdf");
      await downloadTransactionReview(review);
    } catch {
      toast.error("Could not download this review as a PDF.");
    } finally {
      setExporting(false);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      await removeTransactionReview(review.id);
      await navigate({ to: "/reviews", search: { review: undefined }, replace: true });
      toast.success("Review removed");
    } catch {
      toast.error("Could not remove this review.");
      setRemoving(false);
    }
  }

  return <div className="space-y-5">
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-sans text-base font-semibold">{reviewType(review)}</h2>
          <p className="mt-1 break-all font-mono text-sm">{reviewTitle(review)}</p>
          <p className="mt-1 text-sm text-muted-foreground">Saved <time dateTime={new Date(review.savedAt).toISOString()}>{reviewDate(review.savedAt)}</time></p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ReviewPinButton review={review} onUpdated={onUpdated} />
          <Button type="button" size="sm" disabled={exporting} onClick={() => void exportPdf()}>
            {exporting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <FileText aria-hidden="true" />}
            {exporting ? "Preparing PDF..." : "Download PDF"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => downloadFile(
            "chainsight-review-" + review.id.replace(":", "-") + ".json", JSON.stringify(review, null, 2), "application/json",
          )}><Download aria-hidden="true" />Export JSON</Button>
          <Button type="button" variant="ghost" size="sm" disabled={removing} onClick={() => void remove()}>Remove review</Button>
        </div>
      </div>
    </Panel>

    <ReviewWorkflowPanel review={review} onUpdated={onUpdated} />

    {review.kind === "transaction" && <>
      {review.score && <TransactionReport result={review.score} />}
      {review.evidence && <TransactionEvidence evidence={review.evidence} />}
    </>}
    {review.kind === "batch" && <BatchAssessment batch={review.result} alertsOnly={alertsOnly} setAlertsOnly={setAlertsOnly}
      onAnalyze={row => void navigate({ to: "/transactions", search: { batch: review.id, row, fromReview: true } })} />}
    {review.kind === "contract" && <ContractReview report={review.report} source={review.source}
      filename={review.filename ?? null} scannedAt={review.savedAt} />}
    {review.kind === "aml" && <SavedAmlReview review={review} />}
  </div>;
}
