import { toast } from "sonner";
import { z } from "zod";
import { bcccBatchResult, bcccEvidence, bcccQuery, bcccScore, type BcccBatchResult, type BcccEvidence, type BcccScore } from "./bccc";
import { bybitEvidence, bybitReport, bybitScore, bybitTransferQuery, type BybitEvidence, type BybitReport, type BybitScore, type BybitTransferQuery } from "./bybit";
import { diveQuery, diveReport, type DiveReport } from "./dive";

const STORE = "reviews";
export const reviewsChanged = "chainsight:transaction-reviews-changed";

export const reviewStatuses = ["To review", "In progress", "Reviewed"] as const;
export const reviewNotesLimit = 5000;
export const reviewTagLimit = 32;
export const reviewTagCount = 12;

const reviewWorkflow = z.object({
  status: z.enum(reviewStatuses).default("To review"),
  notes: z.string().max(reviewNotesLimit).default(""),
  tags: z.array(z.string().min(1).max(reviewTagLimit)).max(reviewTagCount).default([]),
  pinned: z.boolean().default(false),
  updatedAt: z.number().optional(),
});

export type ReviewWorkflow = z.infer<typeof reviewWorkflow>;
type WorkflowUpdate = Partial<Omit<ReviewWorkflow, "updatedAt">>;

const reviewBase = z.object({
  id: z.string(),
  savedAt: z.number(),
  workflow: reviewWorkflow.default({}),
});
const reviewSchema = z.discriminatedUnion("kind", [
  reviewBase.extend({
    kind: z.literal("transaction"),
    hash: bcccQuery.shape.hash,
    score: bcccScore.optional(),
    evidence: bcccEvidence.optional(),
  }),
  reviewBase.extend({
    kind: z.literal("batch"),
    result: bcccBatchResult,
    filename: z.string().optional(),
  }),
  reviewBase.extend({
    kind: z.literal("contract"),
    report: diveReport,
    source: diveQuery.shape.code,
    filename: diveQuery.shape.filename,
  }),
  reviewBase.extend({
    kind: z.literal("aml"),
    hash: bcccQuery.shape.hash,
    score: bybitScore.optional(),
    reports: z.array(z.object({ transfer: bybitTransferQuery, report: bybitReport })),
    evidence: z.array(z.object({ transfer: bybitTransferQuery, evidence: bybitEvidence })).default([]),
  }),
]);
export type TransactionReview = z.infer<typeof reviewSchema>;
type ReviewData<T = TransactionReview> = T extends TransactionReview ? Omit<T, "id" | "savedAt" | "workflow"> : never;

function openReviews() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open("chainsight-transaction-reviews", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readTransactionReview(id: string) {
  const db = await openReviews();
  try {
    return await new Promise<TransactionReview | undefined>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(id);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const parsed = reviewSchema.safeParse(request.result);
        resolve(parsed.success ? parsed.data : undefined);
      };
    });
  } finally {
    db.close();
  }
}

export async function readTransactionReviews() {
  const db = await openReviews();
  try {
    return await new Promise<TransactionReview[]>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const reviews = request.result.flatMap(value => {
          const parsed = reviewSchema.safeParse(value);
          return parsed.success ? [parsed.data] : [];
        });
        resolve(reviews.sort((left, right) => right.savedAt - left.savedAt));
      };
    });
  } finally {
    db.close();
  }
}

async function changeReview(id: string, update: (previous: TransactionReview | undefined) => TransactionReview | undefined) {
  const db = await openReviews();
  try {
    const result = await new Promise<TransactionReview | undefined>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite");
      const store = transaction.objectStore(STORE);
      const request = store.get(id);
      let next: TransactionReview | undefined;
      request.onsuccess = () => {
        const previous = reviewSchema.safeParse(request.result);
        try {
          next = update(previous.success ? previous.data : undefined);
          if (next) store.put(next);
          else if (previous.success) store.delete(id);
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
      transaction.oncomplete = () => resolve(next);
      transaction.onabort = () => reject(transaction.error);
    });
    window.dispatchEvent(new Event(reviewsChanged));
    return result;
  } finally {
    db.close();
  }
}

function saveReview(id: string, update: (previous: TransactionReview | undefined) => ReviewData) {
  return changeReview(id, previous => ({
    ...update(previous), id, savedAt: Date.now(), workflow: previous?.workflow ?? reviewWorkflow.parse({}),
  })).catch(() => {
    toast.error("Could not save this analysis to Analysis Reviews.");
  });
}

export function saveTransactionReview(hash: string, details: { score?: BcccScore; evidence?: BcccEvidence }) {
  return saveReview("transaction:" + hash, previous => ({
    kind: "transaction", hash,
    ...(previous?.kind === "transaction" && { score: previous.score, evidence: previous.evidence }),
    ...details,
  }));
}

export function saveBatchReview(id: string, result: BcccBatchResult, filename?: string) {
  return saveReview(id, () => ({ kind: "batch", filename, result }));
}

export function saveBatchExplanation(id: string, row: BcccBatchResult["rows"][number]) {
  return changeReview(id, previous => previous?.kind === "batch" ? {
    ...previous,
    result: { ...previous.result, rows: previous.result.rows.map(item => item.row === row.row ? { ...item, explanation: row.explanation } : item) },
  } : previous).catch(() => toast.error("Could not save this row explanation."));
}

export function saveContractReview(report: DiveReport, source: string, filename?: string) {
  return saveReview("contract:" + report.contract_id, previous => ({
    kind: "contract", report, source, filename: filename ?? (previous?.kind === "contract" ? previous.filename : undefined),
  }));
}

export function amlTransferKey(transfer: Pick<BybitTransferQuery, "day" | "edge_id">) {
  return transfer.day + ":" + transfer.edge_id;
}

type AmlReviewUpdate =
  | { score: BybitScore }
  | { transfer: BybitTransferQuery; report: BybitReport }
  | { transfer: BybitTransferQuery; evidence: BybitEvidence };

export function saveAmlReview(hash: string, result: AmlReviewUpdate) {
  return saveReview("aml:" + hash, previous => {
    const saved = previous?.kind === "aml" ? previous : undefined;
    const data = { kind: "aml" as const, hash, score: saved?.score, reports: saved?.reports ?? [], evidence: saved?.evidence ?? [] };
    if ("score" in result) return { ...data, score: result.score };

    const forOtherTransfers = (entry: { transfer: BybitTransferQuery }) =>
      amlTransferKey(entry.transfer) !== amlTransferKey(result.transfer);
    if ("report" in result) return { ...data, reports: [...data.reports.filter(forOtherTransfers), result] };
    return { ...data, evidence: [...data.evidence.filter(forOtherTransfers), result] };
  });
}

export function updateReviewWorkflow(id: string, update: WorkflowUpdate) {
  return changeReview(id, previous => {
    if (!previous) throw new Error("The review is no longer available.");
    const workflow = reviewWorkflow.parse({ ...previous.workflow, ...update, updatedAt: Date.now() });
    return { ...previous, workflow };
  });
}

export function removeTransactionReview(id: string) {
  return changeReview(id, () => undefined);
}
