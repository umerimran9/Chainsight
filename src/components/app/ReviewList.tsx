import { Link } from "@tanstack/react-router";
import { Columns2, Pin, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { ReviewComparison } from "@/components/app/ReviewComparison";
import { ReviewPinButton } from "@/components/app/ReviewWorkflow";
import { Panel, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useModuleState } from "@/lib/module-state";
import { formatReviewScore, reviewDate, reviewRiskScore, reviewSummary, reviewTitle, reviewType, reviewVerdict, verdictLabels } from "@/lib/review-details";
import { reviewStatuses, type TransactionReview } from "@/lib/transaction-reviews";

const initialFilters = { query: "", status: "", verdict: "", type: "", tag: "", from: "", through: "", sort: "newest" };
const analysisTypes = ["Transaction risk assessment", "Etherscan receipt", "AML investigation", "Smart contract scan", "CSV batch", "JSON batch"];

type Filters = typeof initialFilters;

function dateRange(from: string, through: string) {
  const start = from ? new Date(from + "T00:00:00").getTime() : -Infinity;
  if (!through) return { start, end: Infinity };
  const end = new Date(through + "T00:00:00");
  end.setDate(end.getDate() + 1);
  return { start, end: end.getTime() };
}

function visibleReviews(reviews: TransactionReview[], filters: Filters) {
  const query = filters.query.trim().toLowerCase();
  const { start, end } = dateRange(filters.from, filters.through);
  const filtered = reviews.filter(review => {
    const { status, tags } = review.workflow;
    return (!filters.status || filters.status === status)
      && (!filters.verdict || filters.verdict === reviewVerdict(review))
      && (!filters.type || filters.type === reviewType(review))
      && (!filters.tag || tags.some(tag => tag.toLowerCase() === filters.tag))
      && review.savedAt >= start && review.savedAt < end
      && (!query || [reviewTitle(review), reviewType(review), ...tags].some(value => value.toLowerCase().includes(query))
        || (review.kind === "batch" && review.result.rows.some(row => row.hash?.toLowerCase().includes(query))));
  });
  const ranked = filtered.map(review => ({ review, score: filters.sort === "risk" ? (reviewRiskScore(review) ?? -1) : 0 }));
  return ranked.sort((a, b) => Number(b.review.workflow.pinned) - Number(a.review.workflow.pinned)
    || b.score - a.score
    || b.review.savedAt - a.review.savedAt);
}

function FilterSelect({ id, label, value, options, onChange }: {
  id: string; label: string; value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)}
        className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm">
        {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </div>
  );
}

export function ReviewList({ reviews, onUpdated }: {
  reviews: TransactionReview[];
  onUpdated: (review: TransactionReview) => void;
}) {
  const [filters, setFilters] = useModuleState("reviews.filters", initialFilters);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparison, setShowComparison] = useState(false);

  const results = useMemo(() => visibleReviews(reviews, filters), [reviews, filters]);
  const tags = useMemo(() => {
    const entries = reviews.flatMap(review => review.workflow.tags.map(tag => [tag.toLowerCase(), tag] as const));
    return [...new Map(entries)].sort((a, b) => a[1].localeCompare(b[1]));
  }, [reviews]);
  const compared = compareIds.flatMap(id => {
    const review = reviews.find(item => item.id === id);
    return review ? [review] : [];
  });
  const [left, right] = compared;
  const invalidDates = Boolean(filters.from && filters.through && filters.from > filters.through);
  const setFilter = (key: keyof Filters, value: string) => setFilters(previous => ({ ...previous, [key]: value }));

  function toggleComparison() {
    setCompareMode(!compareMode);
    setCompareIds([]);
    setShowComparison(false);
  }

  function choose(id: string) {
    setShowComparison(false);
    setCompareIds(previous => {
      if (previous.includes(id)) return previous.filter(item => item !== id);
      const current = previous.filter(item => reviews.some(review => review.id === item));
      return current.length < 2 ? [...current, id] : current;
    });
  }

  return (
    <div className="space-y-5">
      <Panel>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-48 grow sm:max-w-md">
            <label htmlFor="review-search" className="mb-2 block text-sm font-medium">Find a review</label>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input id="review-search" className="pl-9" type="search" placeholder="Search by hash, analysis type, filename, or tag"
                value={filters.query} onChange={event => setFilter("query", event.target.value)} />
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" aria-pressed={compareMode} onClick={toggleComparison}>
            <Columns2 aria-hidden="true" />{compareMode ? "Exit compare mode" : "Compare reviews"}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <FilterSelect id="review-filter-status" label="Review status" value={filters.status} onChange={value => setFilter("status", value)}
            options={[["", "All statuses"], ...reviewStatuses.map(status => [status, status] as const)]} />
          <FilterSelect id="review-filter-verdict" label="Risk verdict" value={filters.verdict} onChange={value => setFilter("verdict", value)}
            options={[["", "All verdicts"], ...Object.entries(verdictLabels)]} />
          <FilterSelect id="review-filter-type" label="Analysis type" value={filters.type} onChange={value => setFilter("type", value)}
            options={[["", "All types"], ...analysisTypes.map(type => [type, type] as const)]} />
          <FilterSelect id="review-filter-tag" label="Tag" value={filters.tag} onChange={value => setFilter("tag", value)}
            options={[["", "All tags"], ...tags, ...(filters.tag && !tags.some(([key]) => key === filters.tag) ? [[filters.tag, filters.tag] as const] : [])]} />
          <div>
            <label htmlFor="review-filter-from" className="mb-1.5 block text-sm font-medium">Saved from</label>
            <Input id="review-filter-from" type="date" value={filters.from} onChange={event => setFilter("from", event.target.value)} />
          </div>
          <div>
            <label htmlFor="review-filter-through" className="mb-1.5 block text-sm font-medium">Saved through</label>
            <Input id="review-filter-through" type="date" value={filters.through} onChange={event => setFilter("through", event.target.value)} />
          </div>
          <FilterSelect id="review-sort" label="Sort by" value={filters.sort} onChange={value => setFilter("sort", value)}
            options={[["newest", "Newest saved"], ["risk", "Highest risk score"]]} />
          <Button type="button" size="sm" variant="ghost" className="justify-self-start self-end" onClick={() => setFilters(initialFilters)}>
            Reset filters
          </Button>
        </div>

        {invalidDates && <p className="mt-3 text-sm text-destructive" role="alert">Choose an end date on or after the start date.</p>}
        {filters.sort === "risk" && <p className="mt-3 text-sm text-muted-foreground">Pinned reviews stay at the top. Risk sorting uses each review’s highest saved model score.</p>}
        {compareMode && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <p className="text-sm"><strong>{compared.length} of 2 selected.</strong> Choose two reviews from the list.</p>
          <Button type="button" size="sm" disabled={!left || !right || showComparison} onClick={() => setShowComparison(true)}>Show comparison</Button>
        </div>}
      </Panel>

      {showComparison && left && right && <ReviewComparison reviews={[left, right]} onClose={() => setShowComparison(false)} />}

      {results.length ? <ul aria-label="Saved reviews" className="divide-y divide-border rounded-lg border border-border bg-card shadow-soft">
        {results.map(({ review, score }) => {
          const checked = compareIds.includes(review.id);
          const { pinned, status, tags: labels } = review.workflow;
          return <li key={review.id} className="flex items-start gap-2 p-2 sm:items-center sm:px-3">
            {compareMode && <input type="checkbox" checked={checked} disabled={!checked && compared.length === 2}
              aria-label={"Compare " + reviewTitle(review)} className="m-2 h-4 w-4 shrink-0"
              onChange={() => choose(review.id)} />}
            <Link to="/reviews" search={{ review: review.id }}
              className="grid min-w-0 flex-1 gap-2 rounded-sm p-2 text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                  {pinned && <Pin aria-label="Pinned" className="h-3.5 w-3.5 shrink-0" />}
                  <span>{reviewType(review)}</span>
                  <RiskBadge level={status === "Reviewed" ? "low" : status === "In progress" ? "medium" : "none"}>{status}</RiskBadge>
                </div>
                <p className={"break-all font-medium text-primary " + (review.kind === "batch" ? "" : "font-mono")}>{reviewTitle(review)}</p>
                {labels.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{labels.map(tag => (
                  <span key={tag} className="rounded border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">{tag}</span>
                ))}</div>}
              </div>
              <div className="space-y-0.5 sm:text-right">
                <p className="font-medium">{reviewSummary(review)}</p>
                {filters.sort === "risk" && score >= 0 && <p className="font-mono text-muted-foreground">{formatReviewScore(score)}</p>}
                <time className="text-muted-foreground" dateTime={new Date(review.savedAt).toISOString()}>{reviewDate(review.savedAt)}</time>
              </div>
            </Link>
            <ReviewPinButton review={review} onUpdated={onUpdated} compact />
          </li>;
        })}
      </ul> : <Panel><p role="status" className="text-sm text-muted-foreground">No reviews match your filters.</p></Panel>}
    </div>
  );
}
