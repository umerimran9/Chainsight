import { z } from "zod";

export const bybitQuery = z.object({
  query: z.string().trim().toLowerCase().regex(/^(?:0x[\da-f]{64}|\d{1,15})$/, "Enter a full Ethereum transaction hash or a Bybit transfer ID."),
});

const day = z.enum(["first", "second", "third"]);
export const bybitTransferQuery = bybitQuery.extend({ day, edge_id: z.string().regex(/^\d{1,15}$/) });

const prediction = z.object({
  day,
  edge_id: z.string(),
  hash: z.string().regex(/^0x[\da-f]{64}$/i),
  transaction_type: z.string(),
  pred_label: z.union([z.literal(0), z.literal(1)]),
  prob_1: z.number().min(0).max(1),
  split: z.literal("test"),
  model_family: z.literal("GraphSAGE"),
});

export const bybitScore = z.object({ predictions: z.array(prediction).nonempty(), gemini_available: z.boolean() });
export const bybitEvidence = z.object({
  rows: z.array(z.object({
    id: z.string().regex(/^tx_\d+$/),
    hash: z.string().regex(/^0x[\da-f]{64}$/i),
    from: z.string(),
    to: z.string(),
    amount: z.string(),
    asset: z.string(),
    timestamp: z.number().finite(),
    relations: z.array(z.string()),
    depth: z.number().int().nonnegative(),
  })),
  missing_context: z.number().int().nonnegative(),
  truncated: z.boolean(),
  limitations: z.array(z.string()),
});

const finding = z.object({ title: z.string(), description: z.string(), evidence_ids: z.array(z.string()) });
export const bybitReport = z.object({
  model: z.string(),
  analysis: z.object({
    summary: finding,
    observations: z.array(finding),
    potential_red_flags: z.array(finding),
    limitations: z.array(z.string()),
    recommended_review: z.array(z.string()),
  }),
});

export type BybitScore = z.infer<typeof bybitScore>;
export type BybitEvidence = z.infer<typeof bybitEvidence>;
export type BybitReport = z.infer<typeof bybitReport>;
export type BybitTransferQuery = z.infer<typeof bybitTransferQuery>;
