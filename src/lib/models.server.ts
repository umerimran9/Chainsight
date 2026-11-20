/**
 * Scoring engine. If MODEL_API_URL is set, requests go to the analyst's own model service
 * (e.g. a Python API serving the trained .pkl models). Otherwise a transparent rule-based
 * fallback produces scores with the same response shape.
 */
import type { ZodType } from "zod";
import { bybitEvidence, bybitReport, bybitScore, type BybitTransferQuery } from "./bybit";
import {
  MIXERS, VULN_LABELS, levelOf,
  type ContractReport, type Factor,
  type ScoreResponse, type ScoredTx, type Tx, type VulnLabel, type VulnResult,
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

// ---------------- Contracts ----------------
type Rule = { re: RegExp; reason: string; weight: number };
const RULES: Record<VulnLabel, { rules: Rule[]; rec: string }> = {
  Reentrancy: { rules: [
    { re: /\.call\{value:|\.call\.value\(/, reason: "Low-level call forwarding ETH", weight: 0.45 },
    { re: /\.call\(/, reason: "External low-level call", weight: 0.15 },
  ], rec: "Apply checks-effects-interactions and use a ReentrancyGuard (nonReentrant)." },
  "Access Control": { rules: [
    { re: /tx\.origin/, reason: "tx.origin used for authorization", weight: 0.5 },
    { re: /selfdestruct|suicide\(/, reason: "Contract can self-destruct", weight: 0.35 },
    { re: /function\s+(init|initialize|setOwner|changeOwner)\s*\([^)]*\)\s*(public|external)(?![^{]*only)/, reason: "Privileged function without modifier", weight: 0.4 },
    { re: /delegatecall/, reason: "delegatecall to possibly untrusted target", weight: 0.3 },
  ], rec: "Restrict privileged functions with onlyOwner/role checks and avoid tx.origin." },
  Arithmetic: { rules: [
    { re: /pragma solidity\s*[\^>=<]*\s*0\.[4-7]\./, reason: "Compiler < 0.8 without built-in overflow checks", weight: 0.4 },
    { re: /unchecked\s*\{/, reason: "unchecked arithmetic block", weight: 0.25 },
    { re: /[+\-*]=\s*\w+/, reason: "Compound arithmetic on state", weight: 0.08 },
  ], rec: "Use Solidity >= 0.8 or SafeMath, and audit every unchecked block." },
  "Unchecked Return Values": { rules: [
    { re: /^\s*[\w.\[\]]+\.(send|call)\s*[({]/, reason: "Return value of send/call ignored", weight: 0.5 },
    { re: /^\s*\w+\.transfer(From)?\([^)]*\);/, reason: "ERC20 transfer return value ignored", weight: 0.2 },
  ], rec: "Check returned booleans or use SafeERC20 / require(success)." },
  "Denial of Service": { rules: [
    { re: /for\s*\([^)]*\.length/, reason: "Loop bound by dynamic array length", weight: 0.3 },
    { re: /require\([^)]*\.send\(|\.transfer\(/, reason: "Push payment can block execution", weight: 0.2 },
  ], rec: "Prefer pull payments and bound loops; avoid unbounded iteration over storage." },
  "Bad Randomness": { rules: [
    { re: /(blockhash|block\.difficulty|block\.prevrandao|keccak256\([^)]*block\.)/, reason: "On-chain values used as randomness", weight: 0.5 },
    { re: /block\.timestamp\s*%|now\s*%/, reason: "Timestamp modulo used as randomness", weight: 0.45 },
  ], rec: "Use a verifiable randomness source such as Chainlink VRF or commit-reveal." },
  "Front Running": { rules: [
    { re: /function\s+approve\s*\(/, reason: "ERC20 approve race condition", weight: 0.25 },
    { re: /ecrecover\(/, reason: "Signature may be replayed / front-run", weight: 0.2 },
    { re: /keccak256\(abi\.encodePacked\([^)]*(answer|solution|guess)/i, reason: "Secret submitted in plaintext", weight: 0.45 },
  ], rec: "Use commit-reveal, slippage limits, or increaseAllowance patterns." },
  "Time Manipulation": { rules: [
    { re: /(block\.timestamp|\bnow\b)\s*(>|<|>=|<=|==)/, reason: "Logic depends on block timestamp", weight: 0.35 },
    { re: /(>|<|>=|<=|==)\s*(block\.timestamp|\bnow\b)/, reason: "Logic depends on block timestamp", weight: 0.35 },
    { re: /block\.timestamp|\bnow\b/, reason: "Uses block timestamp", weight: 0.15 },
  ], rec: "Avoid tight timestamp dependencies; tolerate ~15s miner drift." },
};

const sev = (p: number): VulnResult["severity"] => (p >= 0.8 ? "critical" : p >= 0.6 ? "high" : p >= 0.35 ? "medium" : p >= 0.1 ? "low" : "none");

export function heuristicContract(code: string): ContractReport {
  const lines = code.split("\n");
  const results: VulnResult[] = VULN_LABELS.map((label) => {
    const findings: VulnResult["findings"] = [];
    let p = 0;
    for (const rule of RULES[label].rules) {
      let hits = 0;
      lines.forEach((ln, i) => {
        if (/^\s*\/\//.test(ln)) return;
        if (rule.re.test(ln)) { hits++; findings.push({ line: i + 1, snippet: ln.trim().slice(0, 140), reason: rule.reason }); }
      });
      if (hits) p += rule.weight * Math.min(1 + (hits - 1) * 0.25, 1.75);
    }
    if (label === "Arithmetic" && /SafeMath/.test(code)) p *= 0.3;
    if (label === "Reentrancy" && /nonReentrant/.test(code)) p *= 0.3;
    if (label === "Access Control" && /onlyOwner|AccessControl/.test(code)) p *= 0.6;
    p = Math.min(0.98, p);
    return { label, probability: Number(p.toFixed(3)), severity: sev(p), findings: findings.slice(0, 25), recommendation: RULES[label].rec };
  });
  const top = results.map((r) => r.probability).sort((a, b) => b - a);
  const overall = Math.round(Math.min(99, ((top[0] ?? 0) * 0.6 + (top[1] ?? 0) * 0.25 + (top[2] ?? 0) * 0.15) * 100));
  const pragma = code.match(/pragma solidity\s*([^;]+);/)?.[1]?.trim() ?? "unknown";
  return {
    source: "heuristic", overall, results,
    metrics: {
      lines: lines.length,
      functions: (code.match(/\bfunction\s+\w+/g) ?? []).length,
      externalCalls: (code.match(/\.(call|delegatecall|send|transfer)\s*[({]/g) ?? []).length,
      payable: (code.match(/\bpayable\b/g) ?? []).length,
      modifiers: (code.match(/\bmodifier\s+\w+/g) ?? []).length,
      pragma,
    },
  };
}

export async function scanContract(code: string): Promise<ContractReport> {
  const base = heuristicContract(code);
  try {
    const out = await callModel<{ probabilities: Record<string, number> }>("/score/contract", { code, labels: VULN_LABELS });
    if (out) {
      const results = base.results.map((r) => { const p = Number(out.probabilities[r.label] ?? 0); return { ...r, probability: p, severity: sev(p) }; });
      const top = results.map((r) => r.probability).sort((a, b) => b - a);
      return { ...base, source: "model", results, overall: Math.round(Math.min(99, ((top[0] ?? 0) * 0.6 + (top[1] ?? 0) * 0.25 + (top[2] ?? 0) * 0.15) * 100)) };
    }
  } catch (e) {
    return { ...base, note: `Model service unavailable (${(e as Error).message}); rule-based scan shown.` };
  }
  return base;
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
