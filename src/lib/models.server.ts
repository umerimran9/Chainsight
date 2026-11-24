/**
 * Transaction scoring supports MODEL_API_URL and a rule-based fallback.
 * DIVE contract and Bybit AML scoring each use their own inference service.
 */
import type { ZodType } from "zod";
import { bcccCsvResult, bcccEvidence, bcccReplay, bcccScore } from "./bccc";
import { bybitEvidence, bybitReport, bybitScore, type BybitTransferQuery } from "./bybit";
import { diveReport, type DiveQuery } from "./dive";
import { getTransactionPair } from "./etherscan.server";
import { liveAssessment, type WatchCursor } from "./live-watch";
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
  outside_bccc: "This hash is outside the BCCC dataset. You can inspect its live Etherscan evidence below.",
  ambiguous_bccc: "This hash has conflicting feature rows in BCCC.",
  invalid_receipt_pair: "The Etherscan transaction and receipt could not be validated together.",
};

async function callBccc<T>(path: string, input: Record<string, unknown>, schema: ZodType<T>, timeout = 10_000) {
  const base = process.env["BCCC_API_URL"] || "http://127.0.0.1:8767";
  const key = process.env["BCCC_API_KEY"];
  const unavailable = { result: null, error: "The BCCC inference service is unavailable." };
  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) {
      const body = await response.json();
      if (response.status === 422 && body?.detail?.code === "invalid_bccc_csv" && typeof body.detail.message === "string") {
        return { result: null, error: body.detail.message as string };
      }
      return { result: null, error: bcccErrors[body?.detail?.code] ?? unavailable.error };
    }
    const parsed = schema.parse(await response.json());
    return { result: parsed, error: null };
  } catch {
    return unavailable;
  }
}

export function scoreBcccFeatureCsv(input: { csv: string; explainRow?: number | undefined }) {
  return callBccc("/score/bccc/csv", input, bcccCsvResult, 120_000);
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
    return { result: null, error: "The BCCC inference service returned a different hash." };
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
  const { result, error } = await callBccc("/score/bccc/live", { hash, ...position, ...pair }, liveAssessment);
  if (!result) throw new Error(error ?? "The BCCC live assessment is unavailable.");
  if (result.evidence.hash !== hash || result.evidence.blockNumber !== String(position.blockNumber)
    || (result.status === "scored" && (result.score.hash !== hash || result.score.blockNumber !== result.evidence.blockNumber))) {
    throw new Error("BCCC returned an assessment for a different transaction.");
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
      return { error: "This source could not be matched to a retained DIVE contract. Use an original DIVE Solidity file.", result: null };
    }
    if (response.status === 409 && body?.detail?.code === "ambiguous_dive") {
      return { error: "This source matches multiple DIVE contracts. Upload the original numerically named .sol file.", result: null };
    }
    if (response.status === 422) return { error: "Submit valid UTF-8 Solidity source up to 200,000 characters.", result: null };
    if (response.status === 401) return { error: "The DIVE service rejected its API credentials.", result: null };
    if (!response.ok) throw new Error(`DIVE HTTP ${response.status}`);
    return { error: null, result: diveReport.parse(body) };
  } catch {
    return { error: "The DIVE service is unavailable. Check that the Python API is running and its frozen model files can be read.", result: null };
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
      return { error: "No eligible transfer was found in the configured Bybit test data.", result: null };
    }
    if (response.status === 503 && body?.detail?.code === "gemini_unconfigured") {
      return { error: "Configure GEMINI_API_KEY and GEMINI_MODEL on the Bybit service to generate reports.", result: null };
    }
    if (response.status === 502 && body?.detail?.code === "gemini_unavailable") {
      return { error: "Gemini could not generate the report. The model result and evidence are still available.", result: null };
    }
    if (response.status === 401) {
      return { error: "The Bybit service rejected its API credentials.", result: null };
    }
    if (!response.ok) throw new Error(`Bybit HTTP ${response.status}`);
    return { error: null, result: schema.parse(body) };
  } catch {
    return { error: "The Bybit service is unavailable. Check that the Python API is running and its model artifacts can be read.", result: null };
  }
}

export const scoreBybit = (data: { query: string }) => requestBybit("", data, bybitScore, 90_000);
export const getBybitEvidence = (data: BybitTransferQuery) => requestBybit("/evidence", data, bybitEvidence, 90_000);
export const getBybitReport = (data: BybitTransferQuery) => requestBybit("/report", data, bybitReport, 280_000);
