import { z } from "zod";

export const bcccQuery = z.object({
  hash: z.string().trim().regex(/^0x[a-fA-F0-9]{64}$/, "Enter a valid Ethereum transaction hash")
    .transform((hash) => hash.toLowerCase()),
});

const bcccScoreSummary = z.object({
  hash: z.string(),
  source: z.literal("bccc_dataset"),
  blockNumber: z.string(),
  score: z.number().min(0).max(1),
  threshold: z.number().min(0).max(1),
  alert: z.boolean(),
  featureCount: z.number().int().positive(),
});

export const bcccReplayQuery = z.object({ cursor: z.number().int().nonnegative() });

export const bcccReplayRow = bcccScoreSummary.extend({
  sequence: z.number().int().positive(),
  transactionIndex: z.number().int().nonnegative(),
}).refine((value) => value.alert === (value.score >= value.threshold));

export const bcccReplay = z.object({
  total: z.number().int().positive(),
  nextCursor: z.number().int().nonnegative(),
  row: bcccReplayRow.nullable(),
}).refine(({ total, nextCursor, row }) => nextCursor <= total
  && (row ? row.sequence === nextCursor : nextCursor === total));

const bcccExplanation = z.object({
    method: z.literal("tree_shap"),
    baseline: z.number().min(0).max(1),
    drivers: z.array(z.object({
      feature: z.string(),
      modelValue: z.number(),
      contribution: z.number(),
    })).max(6),
    otherImpact: z.number(),
});

function explanationMatches(score: number, { baseline, drivers, otherImpact }: z.infer<typeof bcccExplanation>) {
  const reconstructed = drivers.reduce((total, driver) => total + driver.contribution, baseline + otherImpact);
  return Math.abs(reconstructed - score) <= 1e-8;
}

export const bcccScore = bcccScoreSummary.extend({
  explanation: bcccExplanation,
}).refine(value => value.alert === (value.score >= value.threshold) && explanationMatches(value.score, value.explanation));

export const bcccEvidence = z.object({
  hash: z.string(),
  blockNumber: z.string(),
  from: z.string(),
  to: z.string().nullable(),
  logCount: z.number().int().nonnegative(),
  modelFeatureCount: z.number().int().positive(),
  features: z.object({
    length_to: z.string().nullable(),
    gas_used: z.string(),
    gas_efficiency: z.string().nullable(),
    value: z.string(),
    total_gas_cost: z.string(),
    event_activity_flag: z.string(),
    effective_gas_price: z.string(),
    cumulative_gas_used: z.string(),
    is_same_address: z.string(),
    gas_price_ratio: z.string().nullable(),
    length_log: z.string(),
  }),
});

export type BcccReplayRow = z.infer<typeof bcccReplayRow>;
export type BcccScore = z.infer<typeof bcccScore>;
export type BcccEvidence = z.infer<typeof bcccEvidence>;

export const bcccBatchLimit = 8 * 1024 * 1024;
export const bcccBatchQuery = z.object({
  format: z.enum(["csv", "json"]),
  text: z.string().min(1).max(bcccBatchLimit),
  explainRow: z.number().int().positive().optional(),
});
export const bcccBatchResult = z.object({
  source: z.enum(["bccc_csv", "bccc_json"]),
  threshold: z.number().min(0).max(1),
  featureCount: z.number().int().positive(),
  rows: z.array(z.object({
    row: z.number().int().positive(),
    hash: z.string().nullable(),
    score: z.number().min(0).max(1),
    alert: z.boolean(),
    explanation: bcccExplanation.optional(),
  })).min(1).max(5000),
}).refine(result => result.rows.every(row => row.alert === (row.score >= result.threshold)));
export type BcccBatchResult = z.infer<typeof bcccBatchResult>;

export type BcccBatchRow = BcccBatchResult["rows"][number];
export type BcccBatchReport = Omit<BcccScore, "blockNumber" | "hash" | "source"> & {
  row: number;
  hash: BcccBatchRow["hash"];
  source: BcccBatchResult["source"];
};

export function batchTransactionReport(batch: BcccBatchResult, row: BcccBatchRow): BcccBatchReport | null {
  if (!row.explanation || !explanationMatches(row.score, row.explanation)) return null;
  return {
    row: row.row, hash: row.hash, score: row.score, alert: row.alert, explanation: row.explanation,
    threshold: batch.threshold, featureCount: batch.featureCount, source: batch.source,
  };
}

export function batchAnalysisKey(batchId: string, row: number) {
  return ["bccc-batch-analysis", batchId, row] as const;
}
