import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { traceAml } from "@/lib/aml.server";

const address = (char: string) => `0x${char.repeat(40)}`;
const txHash = (char: string) => `0x${char.repeat(64)}`;
const sender = address("a");
const receiver = address("b");
const next = address("c");
const token = address("d");
const seed = txHash("a");
const eventTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
let clock = Date.now();

function api(handlers: Record<string, (params: URLSearchParams) => object>) {
  return vi.fn(async (url: string) => {
    const params = new URL(url).searchParams;
    expect(params.get("chainid")).toBe("1");
    const action = params.get("action")!;
    if (!handlers[action]) throw new Error(`Unexpected action: ${action}`);
    return Response.json(handlers[action](params));
  });
}

function confirmed(value = "0x0", logs: object[] = []) {
  return {
    eth_getTransactionByHash: () => ({ result: { hash: seed, from: sender, to: receiver, value, blockNumber: "0x64", transactionIndex: "0x2" } }),
    eth_getTransactionReceipt: () => ({ result: { status: "0x1", logs } }),
    eth_getBlockByNumber: () => ({ result: { timestamp: "0x1000" } }),
  };
}

function addressTx(hash: string, block: string, index: string, flags = {}) {
  return { hash, from: receiver, to: next, value: "1000000000000000000", blockNumber: block, transactionIndex: index, timeStamp: "4096", isError: "0", ...flags };
}

describe("live AML trace", () => {
  beforeEach(() => {
    vi.stubEnv("ETHERSCAN_API_KEY", "fixture-key");
    vi.stubEnv("MODEL_API_URL", "");
    vi.spyOn(Date, "now").mockImplementation(() => { clock += 1000; return clock; });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does not create an ETH edge or run a score for a zero-value seed", async () => {
    const fetch = api(confirmed());
    vi.stubGlobal("fetch", fetch);
    const trace = await traceAml(seed);
    expect(trace.seedStatus).toBe("confirmed");
    expect(trace.report).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("keeps later same-block transfers, excludes earlier and reverted transfers, and reports failed branches", async () => {
    vi.stubGlobal("fetch", api({
      ...confirmed("0x100"),
      txlist: (params) => {
        if (params.get("address") === next) return { status: "0", message: "NOTOK", result: "Upstream response unavailable" };
        expect(params.get("startblock")).toBe("100");
        expect(params.get("endblock")).toBe("50100");
        return { status: "1", result: [
          addressTx(txHash("b"), "99", "10"),
          addressTx(txHash("c"), "100", "1"),
          addressTx(txHash("d"), "100", "3"),
          addressTx(txHash("e"), "101", "0", { isError: "1" }),
        ] };
      },
    }));
    const trace = await traceAml(seed);
    expect(trace.report?.edges.map((edge) => edge.hash)).toEqual([seed, txHash("d")]);
    expect(trace.report?.edges[0]?.amount).toBe("0.000000000000000256");
    expect(trace.issues).toEqual([`ETH history is unavailable for ${next} at hop 3.`]);
  });

  it("preserves separate ERC-20 events for the same hash without manufacturing ETH", async () => {
    const log = (logIndex: string) => ({ address: token, topics: [eventTopic, `0x${"0".repeat(24)}${sender.slice(2)}`, `0x${"0".repeat(24)}${receiver.slice(2)}`], data: `0x${"f4241".padStart(64, "0")}`, logIndex });
    vi.stubGlobal("fetch", api({
      ...confirmed("0x0", [log("0x1"), log("0x2")]),
      eth_call: () => ({ result: "0x06" }),
      tokentx: (params) => {
        expect(params.get("contractaddress")).toBe(token);
        return { status: "0", message: "No transactions found", result: [] };
      },
    }));
    const trace = await traceAml(seed);
    expect(trace.report?.edges.map(({ asset, amount }) => [asset, amount])).toEqual([[token, "1.000001"], [token, "1.000001"]]);
    expect(new Set(trace.report?.edges.map((edge) => edge.id)).size).toBe(2);
    expect(trace.issues).toEqual([]);
  });

  it("returns explicit pending, reverted, and not-found outcomes", async () => {
    vi.stubGlobal("fetch", api({ eth_getTransactionByHash: () => ({ result: { hash: seed, from: sender } }) }));
    await expect(traceAml(seed)).resolves.toMatchObject({ seedStatus: "pending", report: null });
    vi.stubGlobal("fetch", api({ ...confirmed(), eth_getTransactionReceipt: () => ({ result: { status: "0x0" } }) }));
    await expect(traceAml(seed)).resolves.toMatchObject({ seedStatus: "reverted", report: null });
    vi.stubGlobal("fetch", api({ eth_getTransactionByHash: () => ({ result: null }) }));
    await expect(traceAml(seed)).rejects.toThrow("not found");
  });

  it("reports a failed asset lookup while preserving available wallet transfers", async () => {
    vi.stubGlobal("fetch", api({
      txlist: (params) => params.get("address") === receiver
        ? { status: "1", result: [addressTx(txHash("b"), "100", "1")] }
        : { status: "0", message: "No transactions found", result: [] },
      tokentx: () => ({ status: "0", message: "NOTOK", result: "Upstream response unavailable" }),
    }));
    const trace = await traceAml(receiver);
    expect(trace.report?.edges.map(({ hash }) => hash)).toEqual([txHash("b")]);
    expect(trace.report?.source).toBe("heuristic");
    expect(trace.issues).toEqual([`ERC-20 history is unavailable for ${receiver}.`]);
  });
});
