import { z } from "zod";

export const diveQuery = z.object({
  // Preserve source bytes as text for DIVE hash matching.
  code: z.string().max(200_000, "Solidity source must be at most 200,000 characters.").refine((code) => code.trim().length > 0, "Enter Solidity source."),
  filename: z.string().max(255).optional(),
});

const labels = ["Reentrancy", "Access Control", "Arithmetic", "Unchecked Return Values", "DoS", "Bad Randomness", "Front Running", "Time manipulation"] as const;
const probability = z.number().finite().min(0).max(1);
const prediction = z.object({
  label: z.enum(labels),
  tfidf_probability: probability,
  lightgbm_probability: probability,
  hybrid_probability: probability,
  threshold: probability,
  detected: z.boolean(),
}).refine((row) => row.detected === (row.hybrid_probability >= row.threshold), "DIVE decision does not match its threshold.");

export const diveReport = z.object({
  status: z.literal("success"),
  mode: z.literal("known_dive_contract"),
  contract_id: z.number().int().positive(),
  split: z.string(),
  match_method: z.string(),
  model: z.string().min(1),
  unknown_pre_categories: z.array(z.string()),
  potentially_vulnerable: z.boolean(),
  predictions: z.array(prediction).length(labels.length).refine((rows) => new Set(rows.map((row) => row.label)).size === labels.length, "DIVE must report all eight labels."),
}).refine((report) => report.potentially_vulnerable === report.predictions.some((row) => row.detected), "DIVE overall decision is inconsistent.");

export const diveLabel = (label: z.infer<typeof prediction>["label"]) => {
  if (label === "DoS") return "Denial of Service";
  if (label === "Time manipulation") return "Time Manipulation";
  return label;
};

export type DiveQuery = z.infer<typeof diveQuery>;
export type DiveReport = z.infer<typeof diveReport>;
