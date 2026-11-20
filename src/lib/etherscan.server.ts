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

type K = "hash" | "from" | "to" | "contractAddress" | "value" | "gasPrice" | "gasUsed" | "timeStamp" | "isError" | "input";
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
