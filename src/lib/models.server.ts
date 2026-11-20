/**
 * Scoring engine. If MODEL_API_URL is set, requests go to the analyst's own model service
 * (e.g. a Python API serving the trained .pkl models). Otherwise a transparent rule-based
 * fallback produces scores with the same response shape.
 */
import {
  MIXERS, VULN_LABELS, levelOf,
  type AmlPattern, type AmlReport, type ContractReport, type Factor, type FlowEdge,
  type ScoreResponse, type ScoredTx, type Tx, type VulnLabel, type VulnResult,
} from "./types";

async function callModel<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T | null> {
  const base = process.env["MODEL_API_URL"];
  if (!base) return null;
  const res = await fetch(`${base.replace(/\/$/, "")}${path}`, {
    method: "POST",
    ...(signal ? { signal } : {}),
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

// ---------------- AML ----------------
export function heuristicAml(root: string, edges: FlowEdge[], depthOf: Map<string, number>): Omit<AmlReport, "source" | "patternSource"> {
  const nodes = new Map<string, AmlReport["nodes"][number]>();
  const node = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { id, depth: depthOf.get(id) ?? 0, tags: MIXERS[id] ? [MIXERS[id]] : [] });
  };
  edges.forEach((edge) => { node(edge.from); node(edge.to); });
  const outDeg = new Map<string, Set<string>>(); const inDeg = new Map<string, Set<string>>();
  const outgoing = new Map<string, FlowEdge[]>();
  const activity = new Map<string, Map<string, number>>();
  for (const edge of edges) {
    const from = `${edge.asset}:${edge.from}`;
    const to = `${edge.asset}:${edge.to}`;
    if (edge.from !== edge.to) {
      (outDeg.get(from) ?? outDeg.set(from, new Set()).get(from)!).add(edge.to);
      (inDeg.get(to) ?? inDeg.set(to, new Set()).get(to)!).add(edge.from);
      (outgoing.get(from) ?? outgoing.set(from, []).get(from)!).push(edge);
    }
    if (edge.timeStamp > 0) {
      (activity.get(from) ?? activity.set(from, new Map()).get(from)!).set(edge.hash, edge.timeStamp);
    }
  }

  const patterns: AmlPattern[] = [];
  const maxOut = Math.max(0, ...[...outDeg.values()].map((s) => s.size));
  if (maxOut >= 4) patterns.push({ name: "Fan-out", score: Math.min(30, maxOut * 4), detail: `One address sent the same asset to ${maxOut} recipients` });
  const maxIn = Math.max(0, ...[...inDeg.values()].map((s) => s.size));
  if (maxIn >= 4) patterns.push({ name: "Fan-in", score: Math.min(25, maxIn * 3), detail: `One address received the same asset from ${maxIn} senders` });
  const mixerHits = [...nodes.values()].filter((n) => n.tags.length);
  if (mixerHits.length) patterns.push({ name: "Mixer exposure", score: 45, detail: mixerHits.map((n) => n.tags[0]).join(", ") });
  const eth = edges.filter((edge) => edge.asset === "ETH");
  const round = eth.filter((edge) => !edge.amount.includes(".")).length;
  if (round >= 3 && round / eth.length > 0.3) patterns.push({ name: "Round ETH amounts", score: 12, detail: `${round} of ${eth.length} ETH transfers used whole amounts` });
  const maxDepth = Math.max(0, ...[...nodes.values()].map((n) => n.depth));
  const peel = edges.filter((edge) => edge.from !== edge.to && outgoing.get(`${edge.asset}:${edge.to}`)?.some((later) =>
    later.value < edge.value && later.value > edge.value * 0.7 && (later.blockNumber > edge.blockNumber ||
      (later.blockNumber === edge.blockNumber && later.transactionIndex > edge.transactionIndex)))).length;
  if (peel >= 2) patterns.push({ name: "Possible peeling pattern", score: 18, detail: `${peel} incoming transfers were followed by a slightly smaller outgoing transfer of the same asset` });
  if (maxDepth >= 2 && edges.length >= 6) patterns.push({ name: "Multi-hop activity", score: 10, detail: `The sampled trace reached hop ${maxDepth}` });
  const rapid = Math.max(0, ...[...activity.values()].map((txs) => {
    const times = [...txs.values()].sort((a, b) => a - b);
    return times.slice(1).filter((time, i) => time - times[i]! < 120).length;
  }));
  if (rapid >= 3) patterns.push({ name: "Rapid movement", score: 10, detail: `One sender had ${rapid} gaps under two minutes between transactions of the same asset` });
  const score = clamp(5 + patterns.reduce((s, p) => s + p.score, 0));
  return { root, score, level: levelOf(score), patterns: patterns.sort((a, b) => b.score - a.score), nodes: [...nodes.values()], edges };
}

export async function amlScore(root: string, edges: FlowEdge[], depthOf: Map<string, number>): Promise<AmlReport> {
  const base = heuristicAml(root, edges, depthOf);
  const heuristic = { ...base, source: "heuristic", patternSource: "heuristic" } as const;
  if (edges.some((edge) => edge.asset !== "ETH")) {
    return process.env["MODEL_API_URL"] ? { ...heuristic, note: "Token traces use the built-in indicators. The connected scorer accepts native ETH transfers." } : heuristic;
  }
  try {
    const out = await callModel<{ score?: unknown; patterns?: unknown }>("/score/aml", {
      root,
      edges: edges.map(({ from, to, value, hash, timeStamp }) => ({ from, to, value, hash, timeStamp })),
    }, AbortSignal.timeout(8000));
    if (out) {
      if (typeof out.score !== "number" || !Number.isFinite(out.score) || out.score < 0 || out.score > 100) throw new Error("Invalid AML model score");
      const score = clamp(out.score);
      const patterns = Array.isArray(out.patterns) && out.patterns.every((pattern): pattern is AmlPattern =>
        pattern && typeof pattern.name === "string" && typeof pattern.detail === "string" &&
        typeof pattern.score === "number" && Number.isFinite(pattern.score) && pattern.score >= 0) ? out.patterns as AmlPattern[] : null;
      return { ...base, source: "model", patternSource: patterns ? "model" : "heuristic", score, level: levelOf(score), patterns: patterns ?? base.patterns };
    }
  } catch {
    return { ...heuristic, note: "Model service unavailable or returned an invalid result. Rule-based indicators are shown." };
  }
  return heuristic;
}
