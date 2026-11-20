import type { FlowEdge, Tx } from "./types";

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

type K = "hash" | "from" | "to" | "contractAddress" | "value" | "gasPrice" | "gasUsed" | "timeStamp" | "isError" | "input" | "blockNumber" | "timestamp" | "transactionIndex" | "txreceipt_status" | "logIndex" | "tokenDecimal" | "tokenSymbol";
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

function responseError(action: string, result: Awaited<ReturnType<typeof call>>) {
  const detail = result.error?.message ?? (typeof result.result === "string" ? result.result : result.message);
  const credential = process.env["ETHERSCAN_API_KEY"];
  const message = (credential ? detail?.replaceAll(credential, "[redacted]") : detail)?.slice(0, 200);
  return new Error(`Etherscan ${action}: ${message || "unexpected response"}`);
}

async function history(action: "txlist" | "tokentx", params: Record<string, string>) {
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

async function proxy<T>(action: string, params: Record<string, string>): Promise<T | null> {
  const result = await call({ module: "proxy", action, ...params });
  if (result.error || result.status === "0" || result.result === undefined) throw responseError(action, result);
  return result.result as T | null;
}

const ADDRESS = /^0x[a-f0-9]{40}$/;
const HASH = /^0x[a-f0-9]{64}$/;
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function uint(value: string | undefined) {
  return value && /^(?:\d+|0x[\da-f]+)$/i.test(value) ? Number(value) : NaN;
}

function edgeOf(row: RawTx, asset = "ETH", suffix = "0"): FlowEdge | null {
  const from = row.from?.toLowerCase() ?? "";
  const to = (row.to || (asset === "ETH" ? row.contractAddress : ""))?.toLowerCase() ?? "";
  const hash = row.hash?.toLowerCase() ?? "";
  if (!ADDRESS.test(from) || !ADDRESS.test(to) || !HASH.test(hash) || !row.value || !/^(\d{1,78}|0x[\da-f]{1,64})$/i.test(row.value)) return null;
  const raw = BigInt(row.value);
  const decimals = asset === "ETH" ? 18 : uint(row.tokenDecimal);
  const blockNumber = uint(row.blockNumber);
  const transactionIndex = uint(row.transactionIndex);
  if (raw === 0n || !Number.isInteger(decimals) || decimals < 0 || decimals > 255 || !Number.isSafeInteger(blockNumber) || !Number.isSafeInteger(transactionIndex)) return null;
  const digits = raw.toString().padStart(decimals + 1, "0");
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, "") : "";
  const amount = `${digits.slice(0, digits.length - decimals)}${fraction ? `.${fraction}` : ""}`;
  const timeStamp = uint(row.timeStamp);
  return {
    id: `${hash}:${asset}:${suffix}`, from, to, amount, value: Number(amount), asset, hash, blockNumber, transactionIndex,
    symbol: asset === "ETH" ? "ETH" : row.tokenSymbol?.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 24) || "ERC-20",
    timeStamp: Number.isSafeInteger(timeStamp) && timeStamp < 8_640_000_000_000 ? timeStamp : 0,
  };
}

export async function getAddressTransfers(address: string, limit: number, asset: string, range?: { start: number; end: number }) {
  const rows = await history(asset === "ETH" ? "txlist" : "tokentx", {
    address, offset: String(limit), sort: range ? "asc" : "desc",
    ...(asset.startsWith("0x") ? { contractaddress: asset } : {}),
    ...(range ? { startblock: String(range.start), endblock: String(range.end) } : {}),
  });
  const occurrences = new Map<string, number>();
  const edges: FlowEdge[] = [];
  for (const row of rows) {
    if (asset === "ETH" && (row.isError !== "0" || row.txreceipt_status === "0")) continue;
    const contract = asset === "ETH" ? "ETH" : row.contractAddress?.toLowerCase() ?? "";
    if (contract !== "ETH" && (!ADDRESS.test(contract) || (asset !== "tokens" && contract !== asset))) continue;
    const signature = `${row.hash}:${contract}:${row.from}:${row.to}:${row.value}`.toLowerCase();
    const occurrence = (occurrences.get(signature) ?? 0) + 1;
    occurrences.set(signature, occurrence);
    const suffix = contract === "ETH" ? "0" : row.logIndex ? `log-${uint(row.logIndex)}` : `${signature}:${occurrence}`;
    const edge = edgeOf(row, contract, suffix);
    if (edge && (edge.from === address || edge.to === address)) edges.push(edge);
  }
  return { edges, capped: rows.length >= limit };
}

type Receipt = { status?: string; contractAddress?: string; logs?: { address: string; topics: string[]; data: string; logIndex: string; removed?: boolean }[] };
type TransactionEvidence = { root: string; status: "confirmed" | "pending" | "reverted" | "unverified"; edges: FlowEdge[]; issues: string[] };

export async function getTransactionTransfers(hash: string): Promise<TransactionEvidence | null> {
  const tx = await proxy<RawTx>("eth_getTransactionByHash", { txhash: hash });
  if (tx === null) return null;
  const root = tx.from?.toLowerCase() ?? "";
  if (tx.hash?.toLowerCase() !== hash || !ADDRESS.test(root)) throw new Error("Etherscan returned an invalid transaction record");
  const result: TransactionEvidence = { root, status: "confirmed", edges: [], issues: [] };
  if (!tx.blockNumber) return { ...result, status: "pending" };
  const receipt = await proxy<Receipt>("eth_getTransactionReceipt", { txhash: hash }).catch(() => null);
  if (receipt?.status === "0x0") return { ...result, status: "reverted" };
  if (receipt?.status !== "0x1") return { ...result, status: "unverified", issues: ["Etherscan could not confirm execution status."] };
  let timeStamp = "0";
  try {
    const block = await proxy<RawTx>("eth_getBlockByNumber", { tag: tx.blockNumber, boolean: "false" });
    timeStamp = block?.timestamp ?? "0";
  } catch {
    // Block position still establishes order for the downstream trace.
  }
  if (!uint(timeStamp)) result.issues.push("The seed block timestamp was unavailable.");
  const native = edgeOf({ ...tx, timeStamp, ...(receipt.contractAddress ? { contractAddress: receipt.contractAddress } : {}) });
  if (native) result.edges.push(native);
  if (tx.value && uint(tx.value) > 0 && !native) result.issues.push("The direct ETH transfer could not be verified from the transaction record.");
  const logs = (receipt.logs ?? []).filter((log) => !log.removed && log.topics.length === 3 && log.topics[0] === TRANSFER_TOPIC && /^0x[\da-f]{64}$/i.test(log.data) && ADDRESS.test(log.address.toLowerCase()));
  const contracts = [...new Set(logs.map((log) => log.address.toLowerCase()))];
  const tokenLimit = 6;
  const logLimit = 60;
  if (contracts.length > tokenLimit || logs.length > logLimit) result.issues.push("The seed exceeded the token evidence limit.");
  for (const contract of contracts.slice(0, tokenLimit)) {
    try {
      const tokenDecimal = await proxy<string>("eth_call", { to: contract, data: "0x313ce567", tag: tx.blockNumber });
      if (tokenDecimal === null || !Number.isInteger(uint(tokenDecimal)) || uint(tokenDecimal) > 255) throw new Error("Unavailable decimals");
      for (const log of logs.slice(0, logLimit).filter((entry) => entry.address.toLowerCase() === contract)) {
        const row = { ...tx, timeStamp, tokenDecimal, from: `0x${log.topics[1]!.slice(-40)}`, to: `0x${log.topics[2]!.slice(-40)}`, value: log.data };
        const edge = edgeOf(row, contract, `log-${uint(log.logIndex)}`);
        if (edge) result.edges.push(edge);
      }
    } catch {
      result.issues.push(`Could not verify ERC-20 units for ${contract}.`);
    }
  }
  return result;
}
