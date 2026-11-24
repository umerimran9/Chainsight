import { z } from "zod";
import { bcccQuery } from "./bccc";
import { compareWatchPositions, watchCursor, type WatchCursor, type WatchQuery } from "./live-watch";
import type { Tx } from "./types";

const BASE = "https://api.etherscan.io/v2/api";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let nextRequest = 0;

async function call(params: Record<string, string>) {
  const key = process.env["ETHERSCAN_API_KEY"];
  if (!key) throw new Error("Etherscan key is not configured");
  const now = Date.now();
  const start = Math.max(now, nextRequest);
  nextRequest = start + 400;
  if (start > now) await sleep(start - now);
  const qs = new URLSearchParams({ chainid: "1", ...params, apikey: key });
  const res = await fetch(`${BASE}?${qs}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Etherscan HTTP ${res.status}`);
  return (await res.json()) as { status?: string; message?: string; result: unknown; error?: { message?: string } };
}

type K = "hash" | "from" | "to" | "contractAddress" | "value" | "gasPrice" | "gasUsed" | "timeStamp" | "isError" | "input" | "blockNumber" | "transactionIndex";
type RawTx = { [k in K]?: string };
const toTx = (r: RawTx): Tx => ({
  hash: r.hash ?? "",
  from: (r.from || "").toLowerCase(),
  to: (r.to || r.contractAddress || "").toLowerCase(),
  value: Number(r.value || 0) / 1e18,
  gasPrice: Number(r.gasPrice || 0) / 1e9,
  gasUsed: Number(r.gasUsed || 0),
  timeStamp: Number(r.timeStamp || 0),
  isError: r.isError === "1",
  input: r.input || "0x",
});

export async function getAddressTxs(address: string, limit = 50): Promise<Tx[]> {
  return (await history("txlist", { address, offset: String(limit), sort: "desc" })).map(toTx);
}

const ADDRESS_CONFIRMATIONS = 6;
const NETWORK_CONFIRMATIONS = 2;
const LOOKBACK_BLOCKS = 10;
const POLL_WINDOW = 500;
const PAGE_SIZE = 1000;

function parseTimestamp(value: string | undefined) {
  if (value === undefined || !/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) return undefined;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 253402300799 ? seconds : undefined;
}

async function getNetworkSample(blockNumber: number) {
  const result = await call({
    module: "proxy", action: "eth_getBlockByNumber", tag: "0x" + blockNumber.toString(16), boolean: "true",
  });
  const block = z.object({
    number: z.string().regex(/^0x[0-9a-f]+$/i),
    timestamp: z.string(),
    transactions: z.array(z.object({ hash: bcccQuery.shape.hash, transactionIndex: z.string().regex(/^0x[0-9a-f]+$/i) })),
  }).safeParse(result.result);
  if (result.error || !block.success || Number(block.data.number) !== blockNumber) {
    throw responseError("eth_getBlockByNumber", result);
  }
  const position = { blockNumber: blockNumber + 1, transactionIndex: -1 };
  const first = block.data.transactions[0];
  if (!first) return { cursor: position, transaction: null };
  const rowPosition = watchCursor.parse({ blockNumber, transactionIndex: Number(first.transactionIndex) });
  return {
    cursor: position,
    transaction: { hash: first.hash, position: rowPosition, timestamp: parseTimestamp(block.data.timestamp) },
  };
}

export async function getNextWatchedTransaction({ address, cursor }: WatchQuery) {
  const head = await call({ module: "proxy", action: "eth_blockNumber" });
  if (typeof head.result !== "string" || !/^0x[0-9a-f]+$/i.test(head.result) || !Number.isSafeInteger(Number(head.result))) {
    throw responseError("eth_blockNumber", head);
  }
  const headBlock = Number(head.result);
  const confirmations = address === null ? NETWORK_CONFIRMATIONS : ADDRESS_CONFIRMATIONS;
  const confirmedBlock = Math.max(0, headBlock - confirmations + 1);
  const recent = Math.max(0, confirmedBlock - LOOKBACK_BLOCKS + 1);
  const start = cursor ?? { blockNumber: recent, transactionIndex: -1 };
  if (start.blockNumber > confirmedBlock) return { cursor: start, transaction: null };
  if (address === null) return getNetworkSample(Math.max(start.blockNumber, recent));

  const endBlock = Math.min(confirmedBlock, start.blockNumber + POLL_WINDOW - 1);
  // Include the cursor block so transactions after the last processed index stay visible.
  let next: { hash: string; position: WatchCursor; timestamp: number | undefined } | null = null;
  let lastBlock = start.blockNumber;
  for (let page = 1; ; page++) {
    const rows = await history("txlist", {
      address, startblock: String(start.blockNumber), endblock: String(endBlock),
      page: String(page), offset: String(PAGE_SIZE), sort: "asc",
    });
    for (const row of rows) {
      if (!/^\d+$/.test(row.blockNumber ?? "") || !/^\d+$/.test(row.transactionIndex ?? "")) {
        throw new Error("Etherscan returned a transaction without a valid block position.");
      }
      const position = watchCursor.parse({ blockNumber: Number(row.blockNumber), transactionIndex: Number(row.transactionIndex) });
      if (position.blockNumber < lastBlock || position.blockNumber > endBlock) {
        throw new Error("Etherscan returned an unexpected block order. Retrying the current range.");
      }
      lastBlock = position.blockNumber;
      if (compareWatchPositions(position, start) > 0 && (!next || compareWatchPositions(position, next.position) < 0)) {
        next = { hash: bcccQuery.parse(row).hash, position, timestamp: parseTimestamp(row.timeStamp) };
      }
    }
    // Check the next page if the selected block reaches the page boundary.
    if (rows.length < PAGE_SIZE || (next && lastBlock > next.position.blockNumber)) break;
  }

  return next
    ? { cursor: next.position, transaction: next }
    : { cursor: { blockNumber: endBlock + 1, transactionIndex: -1 }, transaction: null };
}

export async function getTransactionPair(hash: string) {
  const actions = ["eth_getTransactionByHash", "eth_getTransactionReceipt"] as const;
  const [transaction, receipt] = await Promise.all(actions.map(async (action) => {
    const result = await call({ module: "proxy", action, txhash: hash });
    if (result.error || result.status === "0") throw responseError(action, result);
    if (result.result === null) return null;
    if (typeof result.result !== "object" || !result.result || Array.isArray(result.result)) {
      throw responseError(action, result);
    }
    return result.result;
  }));
  if (!transaction) throw new Error("Etherscan did not find this Ethereum transaction.");
  if (!receipt) throw new Error("The transaction does not have a mined receipt yet.");
  return { transaction, receipt };
}

function responseError(action: string, result: Awaited<ReturnType<typeof call>>) {
  const detail = result.error?.message ?? (typeof result.result === "string" ? result.result : result.message);
  const credential = process.env["ETHERSCAN_API_KEY"];
  const message = (credential ? detail?.replaceAll(credential, "[redacted]") : detail)?.slice(0, 200);
  return new Error(`Etherscan ${action}: ${message || "unexpected response"}`);
}

async function history(action: "txlist", params: Record<string, string>) {
  const query = { module: "account", action, page: "1", ...params };
  let result = await call(query);
  if (result.status === "0" && typeof result.result === "string" && /rate limit|server (?:too )?busy/i.test(result.result)) {
    await sleep(850);
    result = await call(query);
  }
  if (result.status === "1" && Array.isArray(result.result)) return result.result as RawTx[];
  if (result.status === "0" && /^No (transactions|records) found$/i.test(result.message ?? "")) return [];
  throw responseError(action, result);
}
