import { describe, expect, it } from "vitest";
import { batchTransactionReport, type BcccBatchResult } from "@/lib/bccc";
import { heuristicTx } from "@/lib/models.server";

const base = { hash: "h", from: "0xa", to: "0xb", value: 0.5, gasPrice: 20, gasUsed: 21000, timeStamp: 1, isError: false, input: "0x" };

describe("scoring", () => {
  it("flags mixer interactions as high risk", () => {
    const r = heuristicTx([{ ...base, to: "0x910cbd523d972eb0a6f4cae4618ad62622b39dbf" }])[0]!;
    expect(r.level).not.toBe("low");
    expect(r.factors.some((f) => f.feature === "Mixer interaction")).toBe(true);
  });
  it("scores a plain small transfer as low risk", () => {
    expect(heuristicTx([base])[0]!.level).toBe("low");
  });
});

describe("batch transaction analysis", () => {
  const batch: BcccBatchResult = {
    source: "bccc_json", threshold: 0.05, featureCount: 74,
    rows: [{ row: 1, hash: null, score: 0.42, alert: true, explanation: {
      method: "tree_shap", baseline: 0.30, drivers: [], otherImpact: 0.12,
    } }],
  };

  it("uses the uploaded row as the report identity when there is no hash", () => {
    expect(batchTransactionReport(batch, batch.rows[0]!)).toMatchObject({
      row: 1, hash: null, source: "bccc_json", score: 0.42, threshold: 0.05, alert: true,
    });
  });

  it("rejects a stored explanation that does not match the batch score", () => {
    expect(batchTransactionReport(batch, { ...batch.rows[0]!, score: 0.35 })).toBeNull();
  });
});
