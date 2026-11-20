import { describe, expect, it } from "vitest";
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
