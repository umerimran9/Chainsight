/**
 * Transaction scoring supports MODEL_API_URL and a rule-based fallback.
 * DIVE contract and Bybit AML scoring each use their own inference service.
 */
import type { ZodType } from "zod";
import { bybitEvidence, bybitReport, bybitScore, type BybitTransferQuery } from "./bybit";
import { diveReport, type DiveQuery } from "./dive";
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
