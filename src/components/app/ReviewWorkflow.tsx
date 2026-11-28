import { Pin, PinOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { reviewDate, reviewTitle } from "@/lib/review-details";
import {
  reviewNotesLimit, reviewStatuses, reviewTagCount, reviewTagLimit, updateReviewWorkflow,
  type ReviewWorkflow, type TransactionReview,
} from "@/lib/transaction-reviews";

type Updated = (review: TransactionReview) => void;

export function ReviewPinButton({ review, onUpdated, compact = false }: {
  review: TransactionReview;
  onUpdated: Updated;
  compact?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const { pinned } = review.workflow;

  async function toggle() {
    setSaving(true);
    try {
      const next = await updateReviewWorkflow(review.id, { pinned: !pinned });
      if (next) onUpdated(next);
    } catch {
      toast.error("Could not update this pin.");
    } finally {
      setSaving(false);
    }
  }

  const label = pinned ? "Unpin review" : "Pin review";
  const Icon = pinned ? PinOff : Pin;
  return (
    <Button type="button" variant="outline" size={compact ? "icon" : "sm"} disabled={saving}
      aria-pressed={pinned} aria-label={label + " " + reviewTitle(review)} title={label}
      className={compact ? "h-8 w-8 shrink-0" : "shrink-0"} onClick={() => void toggle()}>
      <Icon aria-hidden="true" />{!compact && label}
    </Button>
  );
}

export function ReviewWorkflowPanel({ review, onUpdated }: { review: TransactionReview; onUpdated: Updated }) {
  const { workflow } = review;
  const [status, setStatus] = useState<ReviewWorkflow["status"]>();
  const [notes, setNotes] = useState<string>();
  const [tags, setTags] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const savedTags = workflow.tags.join(", ");
  const dirty = (status !== undefined && status !== workflow.status)
    || (notes !== undefined && notes !== workflow.notes)
    || (tags !== undefined && tags !== savedTags);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || saving) return;
    const uniqueTags = new Map<string, string>();
    if (tags !== undefined && tags !== savedTags) {
      for (const value of tags.split(",")) {
        const label = value.trim();
        const key = label.toLowerCase();
        if (label && !uniqueTags.has(key)) uniqueTags.set(key, label);
      }
      if (uniqueTags.size > reviewTagCount || [...uniqueTags.values()].some(tag => tag.length > reviewTagLimit)) {
        setError(`Use up to ${reviewTagCount} tags with at most ${reviewTagLimit} characters each.`);
        return;
      }
    }
    setError("");
    setSaving(true);
    try {
      const next = await updateReviewWorkflow(review.id, {
        ...(status !== undefined && status !== workflow.status && { status }),
        ...(notes !== undefined && notes !== workflow.notes && { notes }),
        ...(tags !== undefined && tags !== savedTags && { tags: [...uniqueTags.values()] }),
      });
      if (next) onUpdated(next);
      setStatus(undefined);
      setNotes(undefined);
      setTags(undefined);
      toast.success("Review updated");
    } catch {
      setError("Could not save your review changes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Review workflow">
      <form className="space-y-4" onSubmit={event => void save(event)}>
        <div className="grid gap-4 sm:grid-cols-[minmax(10rem,1fr)_minmax(0,2fr)]">
          <div>
            <label htmlFor="workflow-status" className="mb-2 block text-sm font-medium">Review status</label>
            <select id="workflow-status" value={status ?? workflow.status} disabled={saving}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              onChange={event => {
                const value = reviewStatuses.find(item => item === event.target.value);
                if (value) setStatus(value);
              }}>
              {reviewStatuses.map(option => <option key={option}>{option}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="workflow-tags" className="mb-2 block text-sm font-medium">Tags</label>
            <Input id="workflow-tags" value={tags ?? savedTags} disabled={saving} aria-describedby="workflow-tags-hint"
              maxLength={reviewTagCount * (reviewTagLimit + 2)}
              onChange={event => setTags(event.target.value)} placeholder="follow-up, same wallet" />
            <p id="workflow-tags-hint" className="mt-1 text-sm text-muted-foreground">Separate tags with commas.</p>
          </div>
        </div>
        <div>
          <label htmlFor="workflow-notes" className="mb-2 block text-sm font-medium">Analyst notes</label>
          <Textarea id="workflow-notes" rows={4} value={notes ?? workflow.notes} disabled={saving}
            onChange={event => setNotes(event.target.value)} maxLength={reviewNotesLimit}
            placeholder="Record what you checked and what needs follow-up." />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={!dirty || saving}>{saving ? "Saving…" : "Save changes"}</Button>
          {workflow.updatedAt !== undefined && <p className="text-sm text-muted-foreground">
            Updated <time dateTime={new Date(workflow.updatedAt).toISOString()}>{reviewDate(workflow.updatedAt)}</time>
          </p>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
    </Panel>
  );
}
