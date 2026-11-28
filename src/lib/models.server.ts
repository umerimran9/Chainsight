/**
 * Transaction scoring supports MODEL_API_URL and a rule-based fallback.
 * DIVE contract and Bybit AML scoring each use their own inference service.
 */
import { z, type ZodType } from "zod";
import { bcccQuery, bcccBatchResult, bcccEvidence, bcccReplay, bcccScore } from "./bccc";
import { bybitEvidence, bybitReport, bybitScore, type BybitTransferQuery } from "./bybit";
import { diveReport, type DiveQuery } from "./dive";
import { getTransactionPair } from "./etherscan.server";
import { liveAssessment, watchCursor, type WatchCursor } from "./live-watch";
import {
  MIXERS, levelOf,
  type Factor, type ScoreResponse, type ScoredTx, type Tx,
} from "./types";

async function callModel<T>(path: string, body: unknown): Promise<T | null> {
  const base = process.env["MODEL_API_URL"];
  if (!base) return null;
  const res = await fetch(`${base.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env["MODEL_API_KEY"] ? { authorization: `Bearer ${process.env["MODEL_API_KEY"]}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Model service HTTP ${res.status}`);
  return (await res.json()) as T;
}

const clamp = (n: number) => Math.max(0, Math.min(99, Math.round(n)));
const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };

// ---------------- Transactions ----------------
export function heuristicTx(txs: Tx[]): ScoredTx[] {
  const medGas = median(txs.map((t) => t.gasPrice).filter((g) => g > 0));
  const byFrom = new Map<string, number[]>();
  txs.forEach((t) => byFrom.set(t.from, [...(byFrom.get(t.from) ?? []), t.timeStamp]));
  return txs.map((t) => {
    const f: Factor[] = [{ feature: "Baseline", contribution: 5, detail: "Base prior for any transaction" }];
    const add = (feature: string, contribution: number, detail: string) => f.push({ feature, contribution, detail });
    if (MIXERS[t.to] || MIXERS[t.from]) add("Mixer interaction", 40, `Touches ${MIXERS[t.to] ?? MIXERS[t.from]}`);
    if (t.value > 100) add("Very high value", 25, `${t.value.toFixed(2)} ETH transferred`);
    else if (t.value > 10) add("High value", 12, `${t.value.toFixed(2)} ETH transferred`);
    if (t.value >= 1 && Math.abs(t.value - Math.round(t.value)) < 1e-9) add("Round amount", 8, "Exact round ETH amounts are common in structuring");
    if (t.isError) add("Failed execution", 10, "Reverted transaction");
    if (medGas > 0 && t.gasPrice > medGas * 3) add("Gas price anomaly", 10, `${t.gasPrice.toFixed(1)} gwei vs median ${medGas.toFixed(1)}`);
    else if (t.gasPrice > 200) add("Gas price anomaly", 10, `${t.gasPrice.toFixed(1)} gwei`);
    if (!t.to) add("Contract creation", 10, "Deploys a new contract");
    if (t.input.startsWith("0x095ea7b3") && /f{32,}/i.test(t.input)) add("Unlimited approval", 14, "approve() with max allowance");
    if (t.from && t.from === t.to) add("Self transfer", 8, "Sender equals receiver");
    const times = byFrom.get(t.from) ?? [];
    const burst = times.filter((x) => Math.abs(x - t.timeStamp) <= 60).length;
    if (burst >= 3) add("Burst activity", 10, `${burst} txs from sender within 60s`);
    if (t.value === 0 && t.input.length > 10 && !t.input.startsWith("0x095ea7b3")) add("Contract call", 3, "Zero-value call with data");
    const score = clamp(f.reduce((s, x) => s + x.contribution, 0));
    return { ...t, score, level: levelOf(score), factors: f.sort((a, b) => b.contribution - a.contribution) };
  });
}

export async function scoreTxs(txs: Tx[]): Promise<ScoreResponse> {
  try {
    const out = await callModel<{ results: { hash: string; score: number; factors?: Factor[] }[] }>("/score/transactions", { transactions: txs });
    if (out) {
      const m = new Map(out.results.map((r) => [r.hash, r]));
      return {
        source: "model",
        results: txs.map((t) => { const r = m.get(t.hash); const s = clamp(r?.score ?? 0); return { ...t, score: s, level: levelOf(s), factors: r?.factors ?? [] }; }),
      };
    }
  } catch (e) {
    return { source: "heuristic", note: `Model service unavailable (${(e as Error).message}); rule-based scores shown.`, results: heuristicTx(txs) };
  }
  return { source: "heuristic", results: heuristicTx(txs) };
}

const bcccErrors: Record<string, string> = {
  outside_bccc: "This transaction is outside the available risk scoring coverage. You can still view its Etherscan details.",
  ambiguous_bccc: "Conflicting transaction records prevented a risk assessment.",
  invalid_receipt_pair: "The Etherscan transaction and receipt could not be validated together.",
};

async function callBccc<T>(
  path: string,
  input: Record<string, unknown>,
  schema: ZodType<T>,
  timeout = 10_000,
  retryTimeout?: number,
) {
  const base = process.env["BCCC_API_URL"] || "http://127.0.0.1:8767";
  const key = process.env["BCCC_API_KEY"];
  const url = `${base.replace(/\/+$/, "")}${path}`;
  const headers = { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) };
  const body = JSON.stringify(input);
  const timeouts = retryTimeout === undefined ? [timeout] : [timeout, retryTimeout];
  for (const [attempt, limit] of timeouts.entries()) {
    const canRetry = attempt + 1 < timeouts.length;
    if (attempt) await new Promise(resolve => setTimeout(resolve, 750));
    let response: Response;
    try {
      response = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(limit) });
    } catch (error) {
      if (canRetry) continue;
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return { result: null, error: timedOut ? "The risk assessment timed out. Try again." : "Could not reach the transaction security service." };
    }

    if (!response.ok) {
      if (canRetry && [429, 500, 502, 503, 504].includes(response.status)) continue;
      const problem = await response.json().catch(() => null);
      const code = problem?.detail?.code;
      if (response.status === 422 && ["invalid_bccc_csv", "invalid_bccc_json"].includes(code) && typeof problem.detail.message === "string") {
        return { result: null, error: (problem.detail.message as string)
          .replaceAll("BCCC feature", "transaction data")
          .replace("model's numeric range", "supported numeric range") };
      }
      if (response.status === 401) return { result: null, error: "The transaction security service rejected its API credentials." };
      return { result: null, error: bcccErrors[code] ?? `The transaction security service returned HTTP ${response.status}.` };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      if (timedOut && canRetry) continue;
      return { result: null, error: timedOut ? "The risk assessment timed out. Try again." : "The transaction security service returned an unreadable response." };
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return { result: null, error: "The risk assessment returned an unexpected response." };
    return { result: parsed.data, error: null };
  }
  return { result: null, error: "The transaction security service is unavailable." };
}

export function scoreBcccFeatureBatch(input: { format: "csv" | "json"; text: string; explainRow?: number | undefined }) {
  const { format, text, explainRow } = input;
  const payload = format === "json" ? { text, explainRow } : { csv: text, explainRow };
  return callBccc("/score/bccc/" + format, payload, bcccBatchResult, 120_000);
}

const bcccReplayPosition = z.object({
  total: z.number().int().positive(),
  entry: z.object({ hash: bcccQuery.shape.hash, position: watchCursor }).nullable(),
});

export function getBcccReplayPosition(cursor: number) {
  return callBccc("/replay/bccc/position", { cursor }, bcccReplayPosition, 10_000, 20_000);
}

export async function scoreNextBcccReplay(cursor: number) {
  const response = await callBccc("/replay/bccc", { cursor }, bcccReplay);
  if (response.result?.row && response.result.nextCursor !== cursor + 1) {
    return { result: null, error: "The BCCC replay returned an unexpected sequence number." };
  }
  return response;
}

export async function scanBccc(hash: string) {
  const response = await callBccc("/score/bccc", { hash, explain: true }, bcccScore);
  if (response.result && response.result.hash !== hash) {
    return { result: null, error: "The risk assessment returned a different transaction hash." };
  }
  return response;
}

export async function inspectBcccEvidence(hash: string) {
  try {
    const pair = await getTransactionPair(hash);
    return await callBccc("/features/bccc", { hash, ...pair }, bcccEvidence);
  } catch (error) {
    return { result: null, error: error instanceof Error ? error.message : "Etherscan evidence is unavailable." };
  }
}

export async function assessLiveBccc(hash: string, position: WatchCursor) {
  const pair = await getTransactionPair(hash);
  const { result, error } = await callBccc("/score/bccc/live", { hash, ...position, ...pair }, liveAssessment, 12_000, 30_000);
  if (!result) throw new Error(error ?? "The transaction risk assessment is unavailable.");
  if (result.evidence.hash !== hash || result.evidence.blockNumber !== String(position.blockNumber)
    || (result.status === "scored" && (result.score.hash !== hash || result.score.blockNumber !== result.evidence.blockNumber))) {
    throw new Error("The risk assessment did not match the requested transaction.");
  }
  const status = "status" in pair.receipt ? pair.receipt.status : undefined;
  const execution = status === "0x1" ? "success" : status === "0x0" ? "reverted" : "unknown";
  return { assessment: result, execution } as const;
}

export async function scanContract(data: DiveQuery) {
  const base = (process.env["DIVE_API_URL"] || "http://127.0.0.1:8766").replace(/\/+$/, "");
  const credential = process.env["DIVE_API_KEY"];
  try {
    const response = await fetch(`${base}/score/contract`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(credential ? { authorization: `Bearer ${credential}` } : {}) },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.json();
    if (response.status === 404 && body?.detail?.code === "outside_dive") {
      return { error: "This Solidity source is outside the scanner’s coverage.", result: null };
    }
    if (response.status === 409 && body?.detail?.code === "ambiguous_dive") {
      return { error: "This source matches multiple contracts. Upload the original .sol file with its numeric filename.", result: null };
    }
    if (response.status === 422) return { error: "Submit valid UTF-8 Solidity source up to 200,000 characters.", result: null };
    if (response.status === 401) return { error: "The contract scanning service rejected its API credentials.", result: null };
    if (!response.ok) throw new Error(`DIVE HTTP ${response.status}`);
    return { error: null, result: diveReport.parse(body) };
  } catch {
    return { error: "The contract scanning service is unavailable. Try again.", result: null };
  }
}

async function requestBybit<T>(path: string, data: object, schema: ZodType<T>, timeout: number) {
  const base = (process.env["BYBIT_API_URL"] || "http://127.0.0.1:8765").replace(/\/+$/, "");
  const credential = process.env["BYBIT_API_KEY"];
  try {
    const response = await fetch(`${base}/score/aml${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(credential ? { authorization: `Bearer ${credential}` } : {}) },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(timeout),
    });
    const body = await response.json();
    if (response.status === 404 && body?.detail?.code === "outside_coverage") {
      return { error: "No eligible transfer was found for this transaction.", result: null };
    }
    if (response.status === 503 && body?.detail?.code === "gemini_unconfigured") {
      return { error: "Investigation reports are currently unavailable.", result: null };
    }
    if (response.status === 503 && body?.detail?.code === "gemini_credentials") {
      return { error: "Gemini rejected the report service credentials. Update the configured API key and try again.", result: null };
    }
    if (response.status === 503 && body?.detail?.code === "gemini_busy") {
      return { error: "Another Gemini report is in progress. Try again in a moment.", result: null };
    }
    if (response.status === 429 && body?.detail?.code === "gemini_rate_limited") {
      return { error: "Gemini’s rate limit was reached. Try generating the report later.", result: null };
    }
    if (response.status === 504 && body?.detail?.code === "gemini_timed_out") {
      return { error: "Gemini timed out. You can retry the report and continue reviewing the transfer evidence.", result: null };
    }
    if (response.status === 502 && body?.detail?.code === "gemini_unavailable") {
      return { error: "Gemini could not generate the report. The transfer risk assessment and supporting evidence are still available.", result: null };
    }
    if (response.status === 401) {
      return { error: "The AML investigation service rejected its API credentials.", result: null };
    }
    if (!response.ok) throw new Error(`Bybit HTTP ${response.status}`);
    return { error: null, result: schema.parse(body) };
  } catch (error) {
    if (path === "/report" && error instanceof Error && error.name === "TimeoutError") {
      return { error: "The Gemini report request timed out. Try again.", result: null };
    }
    return { error: "The AML investigation service is unavailable. Try again.", result: null };
  }
}

export const scoreBybit = (data: { query: string }) => requestBybit("", data, bybitScore, 90_000);
export const getBybitEvidence = (data: BybitTransferQuery) => requestBybit("/evidence", data, bybitEvidence, 90_000);
export const getBybitReport = (data: BybitTransferQuery) => requestBybit("/report", data, bybitReport, 90_000);
