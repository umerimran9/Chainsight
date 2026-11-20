export type Tx = {
  hash: string;
  from: string;
  to: string;
  value: number; // ETH
  gasPrice: number; // gwei
  gasUsed: number;
  timeStamp: number; // unix seconds
  isError: boolean;
  input: string;
};

export type Factor = { feature: string; contribution: number; detail: string };
export type RiskLevel = "low" | "medium" | "high";
export type ScoredTx = Tx & { score: number; level: RiskLevel; factors: Factor[] };
export type ScoreSource = "model" | "heuristic";

export type ScoreResponse = { results: ScoredTx[]; source: ScoreSource; note?: string };

export const VULN_LABELS = [
  "Reentrancy",
  "Access Control",
  "Arithmetic",
  "Unchecked Return Values",
  "Denial of Service",
  "Bad Randomness",
  "Front Running",
  "Time Manipulation",
] as const;
export type VulnLabel = (typeof VULN_LABELS)[number];

export type Finding = { line: number; snippet: string; reason: string };
export type VulnResult = {
  label: VulnLabel;
  probability: number; // 0-1
  severity: "none" | "low" | "medium" | "high" | "critical";
  findings: Finding[];
  recommendation: string;
};
export type ContractReport = {
  source: ScoreSource;
  note?: string;
  overall: number; // 0-100
  results: VulnResult[];
  metrics: { lines: number; functions: number; externalCalls: number; payable: number; modifiers: number; pragma: string };
};

export type FlowNode = { id: string; depth: number; tags: string[]; inValue: number; outValue: number };
export type FlowEdge = {
  id: string;
  from: string;
  to: string;
  value: number;
  amount: string;
  asset: string; // ETH or the ERC-20 contract address
  symbol: string;
  blockNumber: number;
  transactionIndex: number;
  hash: string;
  timeStamp: number;
};
export type AmlPattern = { name: string; score: number; detail: string };
export type AmlReport = {
  source: ScoreSource;
  patternSource: ScoreSource;
  note?: string;
  root: string;
  score: number;
  level: RiskLevel;
  patterns: AmlPattern[];
  nodes: Omit<FlowNode, "inValue" | "outValue">[];
  edges: FlowEdge[];
};

export type AmlTrace = {
  query: string;
  seedStatus?: "confirmed" | "pending" | "reverted" | "unverified";
  issues: string[];
  report: AmlReport | null;
};

export function levelOf(score: number): RiskLevel {
  return score >= 65 ? "high" : score >= 35 ? "medium" : "low";
}

export const MIXERS: Record<string, string> = {
  "0x722122df12d4e14e13ac3b6895a86e84145b6967": "Tornado Cash Router",
  "0x910cbd523d972eb0a6f4cae4618ad62622b39dbf": "Tornado Cash 10 ETH",
  "0x47ce0c6ed5b0ce3d3a51fdb1c52dc66a7c3c2936": "Tornado Cash 1 ETH",
  "0xa160cdab225685da1d56aa342ad8841c3b53f291": "Tornado Cash 100 ETH",
  "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc": "Tornado Cash 0.1 ETH",
};

export const shortAddr = (a: string) => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || "—");
