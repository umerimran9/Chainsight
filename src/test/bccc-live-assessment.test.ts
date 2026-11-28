import { afterEach, describe, expect, it, vi } from "vitest";
import { getTransactionPair } from "../lib/etherscan.server";
import { assessLiveBccc } from "../lib/models.server";

vi.mock("../lib/etherscan.server", () => ({ getTransactionPair: vi.fn() }));

const hash = "0x" + "a".repeat(64);
const address = "0x" + "b".repeat(40);
const position = { blockNumber: 42, transactionIndex: 1 };

describe("BCCC live assessment", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("retries transient inference without fetching a second Etherscan receipt", async () => {
    vi.useFakeTimers();
    const pair = { transaction: { hash }, receipt: { status: "0x1", transactionHash: hash } };
    vi.mocked(getTransactionPair).mockResolvedValue(pair);
    const response = {
      status: "scored",
      evidence: {
        hash, blockNumber: "42", from: address, to: address, logCount: 0, modelFeatureCount: 74,
        features: {
          length_to: "42", gas_used: "21000", gas_efficiency: "1", value: "0", total_gas_cost: "0",
          event_activity_flag: "0", effective_gas_price: "0", cumulative_gas_used: "21000",
          is_same_address: "1", gas_price_ratio: null, length_log: "0",
        },
      },
      score: {
        hash, blockNumber: "42", source: "bccc_dataset", score: 0.3, alert: true, threshold: 0.05, featureCount: 74,
        explanation: { method: "tree_shap", baseline: 0.3, drivers: [], otherImpact: 0 },
      },
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ detail: { code: "bccc_unavailable" } }, { status: 503 }))
      .mockResolvedValueOnce(Response.json(response));
    vi.stubGlobal("fetch", fetcher);

    const scoring = assessLiveBccc(hash, position);
    await vi.runAllTimersAsync();
    expect(await scoring).toEqual({ assessment: response, execution: "success" });
    expect(getTransactionPair).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const requests = fetcher.mock.calls.map(([, request]) => JSON.parse(request.body));
    expect(requests).toEqual([{ hash, ...position, ...pair }, { hash, ...position, ...pair }]);
  });

  it("reports rejected credentials without retrying", async () => {
    vi.mocked(getTransactionPair).mockResolvedValue({ transaction: {}, receipt: {} });
    const fetcher = vi.fn().mockResolvedValue(Response.json({ detail: "Invalid API key" }, { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(assessLiveBccc(hash, position)).rejects.toThrow("rejected its API credentials");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
