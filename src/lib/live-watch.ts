import { z } from "zod";
import { bcccEvidence, bcccQuery, bcccScore } from "./bccc";

export const watchAddress = z.string().trim().regex(/^0x[0-9a-fA-F]{40}$/, "Enter a valid Ethereum address")
  .transform((value) => value.toLowerCase());

export const watchCursor = z.object({
  blockNumber: z.number().int().nonnegative(),
  transactionIndex: z.number().int().min(-1),
});

export const watchQuery = z.object({ address: watchAddress.nullable(), cursor: watchCursor.nullable() });

export const liveAssessment = z.discriminatedUnion("status", [
  z.object({ status: z.literal("scored"), evidence: bcccEvidence, score: bcccScore }),
  z.object({
    status: z.literal("unscored"),
    evidence: bcccEvidence,
    reason: z.enum(["outside_bccc", "ambiguous_bccc", "bccc_block_mismatch"]),
  }),
]);

export const liveWatchRow = z.object({
  hash: bcccQuery.shape.hash,
  position: watchCursor,
  timestamp: z.number().int().nonnegative().max(253402300799).optional(),
  execution: z.enum(["success", "reverted", "unknown"]).optional(),
  assessment: liveAssessment,
});

export const watchSnapshot = z.object({
  address: watchAddress.nullable(),
  cursor: watchCursor.nullable(),
  running: z.boolean(),
  rows: z.array(liveWatchRow).max(25),
});

export type WatchCursor = z.infer<typeof watchCursor>;
export type WatchQuery = z.infer<typeof watchQuery>;
export type LiveWatchRow = z.infer<typeof liveWatchRow>;
export type WatchSnapshot = z.infer<typeof watchSnapshot>;

export function compareWatchPositions(left: WatchCursor, right: WatchCursor) {
  return left.blockNumber - right.blockNumber || left.transactionIndex - right.transactionIndex;
}
