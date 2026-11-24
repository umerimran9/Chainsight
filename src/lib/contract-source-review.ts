import type { DiveReport } from "./dive";

type Label = DiveReport["predictions"][number]["label"];

// Source navigation cues. Model decisions come from the contract-level DIVE report.
const cues: Record<Label, { pattern: RegExp; caption: string }> = {
  Reentrancy: { pattern: /\.\s*(?:call|send|transfer)\s*[({.]/, caption: "External call site" },
  "Access Control": { pattern: /\b(?:onlyOwner|onlyRole|hasRole|selfdestruct)\b|\b(?:tx\s*\.\s*origin|msg\s*\.\s*sender)\b/, caption: "Caller or privileged operation" },
  Arithmetic: { pattern: /\bunchecked\b|[+*/%-]=|\+\+|--/, caption: "Arithmetic operation" },
  "Unchecked Return Values": { pattern: /\b(?:delegatecall|staticcall|call|send)\s*[({.]/, caption: "Call result to inspect" },
  DoS: { pattern: /\b(?:for|while|revert)\s*\(/, caption: "Loop or explicit revert" },
  "Bad Randomness": { pattern: /\b(?:blockhash|prevrandao|difficulty|keccak256)\b/, caption: "Hash or block-derived input" },
  "Front Running": { pattern: /\b(?:swap\w*|bid|approve|amountOutMin|minAmountOut|deadline)\b/i, caption: "Ordering-sensitive operation to inspect" },
  "Time manipulation": { pattern: /\bblock\s*\.\s*timestamp\b|\bnow\b/, caption: "Time reference" },
};

export function reviewSource(source: string, labels: Label[]) {
  // Keep original line positions while masking comments and quoted text.
  const masked = source.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
    match => match.replace(/[^\r\n]/g, " "));
  const code = masked.split(/\r\n|\r|\n/);
  const listing = source.split(/\r\n|\r|\n/).map((text, index) => ({
    number: index + 1, text,
    cues: labels.filter(label => cues[label].pattern.test(code[index] ?? ""))
      .map(label => ({ label, caption: cues[label].caption })),
  }));
  const declarations = Array.from(masked.matchAll(/\b(?:function(?:\s+\w+)?|receive|fallback|constructor)\s*\([^;{}]*?\)\s*([^;{}]*)/g));
  return {
    listing,
    functions: declarations.length,
    payable: declarations.filter(match => /\bpayable\b/.test((match[1] ?? "").split(/\breturns\b/)[0] ?? "")).length,
    calls: (masked.match(/\.\s*(?:call|delegatecall|staticcall|send|transfer)\s*[(.{]|\b(?:delegatecall|staticcall|call)\s*\(/g) ?? []).length,
    compiler: masked.match(/\bpragma\s+solidity\s+([^;]+);/)?.[1]?.trim() ?? "Unspecified",
  };
}
