import { z } from "zod";

export const bybitQuery = z.object({
  query: z.string().trim().toLowerCase().regex(/^0x[\da-f]{64}$/, "Enter an Ethereum transaction hash with 0x followed by 64 hex characters."),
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
const sankeyFlow = z.object({
  asset: z.string(),
  mode: z.enum(["shared_addresses", "events_for_cycles"]),
  nodes: z.array(z.object({ name: z.string(), label: z.string(), color: z.string() })),
  links: z.array(z.object({
    source: z.number().int().nonnegative(), target: z.number().int().nonnegative(),
    value: z.number().finite().positive(), id: z.string(), amount: z.string(), color: z.string(),
  })),
});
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
    chain: z.string().optional(),
    asset_symbol: z.string().optional(),
    bridge_destination: z.object({
      chain: z.string().nullable(), asset: z.string().nullable(), recipient: z.string().nullable(),
    }).nullable().optional(),
    swap_counterpart: z.object({
      asset: z.string().nullable(), amount: z.string().nullable(), contract: z.string().nullable(),
    }).nullable().optional(),
  })),
  missing_context: z.number().int().nonnegative(),
  truncated: z.boolean(),
  limitations: z.array(z.string()),
  flows: z.array(sankeyFlow),
  focused_flows: z.array(sankeyFlow).nullable(),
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
export type BybitEvidenceRow = BybitEvidence["rows"][number];
export type BybitSankeyFlow = z.infer<typeof sankeyFlow>;
export type BybitReport = z.infer<typeof bybitReport>;
export type BybitTransferQuery = z.infer<typeof bybitTransferQuery>;
