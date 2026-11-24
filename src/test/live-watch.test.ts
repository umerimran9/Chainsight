import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getNextWatchedTransaction } from "../lib/etherscan.server";

const address = "0x" + "1".repeat(40);
const hash = (index: number) => "0x" + index.toString(16).padStart(64, "0");
const row = (block: number, index: number) => ({
  hash: hash(index),
  blockNumber: String(block),
  transactionIndex: String(index),
});

function mockEtherscan(pages: Record<string, ReturnType<typeof row>[]>) {
  return vi.fn(async (input: string) => {
    const params = new URL(input).searchParams;
    if (params.get("action") === "eth_blockNumber") return Response.json({ result: "0x6e" });
    const rows = pages[params.get("page") ?? "1"] ?? [];
    return Response.json(rows.length
      ? { status: "1", result: rows }
      : { status: "0", message: "No transactions found", result: [] });
  });
}

describe("live watch cursor", () => {
  beforeEach(() => {
    vi.stubEnv("ETHERSCAN_API_KEY", "test");
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function step(cursor: { blockNumber: number; transactionIndex: number } | null) {
    const result = getNextWatchedTransaction({ address, cursor });
    await vi.runAllTimersAsync();
    return result;
  }

  it("returns one transaction at a time in block order, including unseen rows in the cursor block", async () => {
    const requests = mockEtherscan({ "1": [row(104, 7), row(104, 2), row(105, 8)] });
    vi.stubGlobal("fetch", requests);
    const first = await step(null);
    expect(first.transaction?.hash).toBe(hash(2));
    expect(first.cursor).toEqual({ blockNumber: 104, transactionIndex: 2 });
    const second = await step(first.cursor);
    expect(second.transaction?.hash).toBe(hash(7));
    expect(second.cursor).toEqual({ blockNumber: 104, transactionIndex: 7 });
    const third = await step(second.cursor);
    expect(third.transaction?.hash).toBe(hash(8));
    const queries = requests.mock.calls.map(([url]) => new URL(url).searchParams).filter((p) => p.get("action") === "txlist");
    expect(queries.map((p) => [p.get("startblock"), p.get("endblock")])).toEqual([
      ["96", "105"], ["104", "105"], ["104", "105"],
    ]);
  });

  it("looks across Etherscan pages before advancing past transactions in the same block", async () => {
    const firstPage = Array.from({ length: 1000 }, (_, i) => row(104, i + 10));
    vi.stubGlobal("fetch", mockEtherscan({ "1": firstPage, "2": [row(104, 3), row(105, 9)] }));
    const result = await step({ blockNumber: 104, transactionIndex: 2 });
    expect(result.transaction?.hash).toBe(hash(3));
  });

  it("samples the mainnet feed from recent confirmed blocks and advances once per block", async () => {
    const requests = vi.fn(async (input: string) => {
      const params = new URL(input).searchParams;
      if (params.get("action") === "eth_blockNumber") return Response.json({ result: "0x6e" });
      expect(params.get("action")).toBe("eth_getBlockByNumber");
      expect(params.get("boolean")).toBe("true");
      const tag = params.get("tag");
      return Response.json({
        result: {
          number: tag,
          timestamp: "0x1234",
          transactions: [{ hash: hash(Number(tag)), transactionIndex: "0x0" }],
        },
      });
    });
    vi.stubGlobal("fetch", requests);
    const first = getNextWatchedTransaction({ address: null, cursor: { blockNumber: 42, transactionIndex: -1 } });
    await vi.runAllTimersAsync();
    const sample = await first;
    expect(sample.transaction).toEqual({ hash: hash(100), position: { blockNumber: 100, transactionIndex: 0 }, timestamp: 0x1234 });
    expect(sample.cursor).toEqual({ blockNumber: 101, transactionIndex: -1 });
    const next = getNextWatchedTransaction({ address: null, cursor: sample.cursor });
    await vi.runAllTimersAsync();
    expect((await next).transaction?.hash).toBe(hash(101));
  });

  it("checkpoints empty ranges and waits for a new confirmed block", async () => {
    const requests = mockEtherscan({});
    vi.stubGlobal("fetch", requests);
    const empty = await step(null);
    expect(empty).toEqual({ cursor: { blockNumber: 106, transactionIndex: -1 }, transaction: null });
    expect(await step(empty.cursor)).toEqual(empty);
    expect(requests.mock.calls.map(([url]) => new URL(url).searchParams.get("action")))
      .toEqual(["eth_blockNumber", "txlist", "eth_blockNumber"]);
  });
});
