import type { BcccScore } from "./bccc";

const meta: Record<string, { label: string; meaning: string }> = {
  value: { label: "Transaction value (wei)", meaning: "the amount of ETH in wei recorded for this transaction" },
  gas_used: { label: "Gas used", meaning: "the amount of gas consumed by the transaction" },
  effective_gas_price: { label: "Effective gas price (wei)", meaning: "the amount paid per unit of gas" },
  total_gas_cost: { label: "Total gas cost (wei)", meaning: "the total fee recorded for the transaction" },
  cumulative_gas_used: { label: "Cumulative gas used", meaning: "the total gas used in the block up to and including this transaction" },
  event_activity_flag: { label: "Event activity", meaning: "whether the receipt recorded event activity" },
  is_same_address: { label: "Same sender and recipient", meaning: "whether the sender and recipient matched" },
  length_log: { label: "Log topics", meaning: "the recorded length of the receipt?s event topics" },
  Name_Entropy: { label: "token name entropy", meaning: "the variety and frequency of characters in the stored token name" },
  Symbol_Entropy: { label: "token symbol entropy", meaning: "the variety and frequency of characters in the stored token symbol" },
  Name_Uppercase_Ratio: { label: "uppercase share of token name", meaning: "the share of characters in the stored token name that are uppercase" },
  Symbol_Contains_XYZ: { label: "X, Y, or Z in the token symbol", meaning: "whether the stored symbol includes X, Y, or Z" },
  TokenQuantity: { label: "raw token quantity", meaning: "the token quantity recorded in BCCC" },
  Log_Quantity: { label: "log of raw token quantity", meaning: "the log-transformed token quantity recorded in BCCC" },
  Normalized_Quantity: { label: "normalized token quantity", meaning: "the token quantity scaled by its stored decimals" },
  Log_Normalized_Quantity: { label: "log of normalized token quantity", meaning: "the log-transformed normalized token quantity" },
  TokenDivisor: { label: "token decimals", meaning: "the stored decimals used to normalize the token quantity" },
};

export function bcccFeature(feature: string) {
  const match = /^(erc_20|erc_721)_(.+)$/.exec(feature);
  const key = match?.[2] ?? feature;
  const prefix = match ? (match[1] === "erc_20" ? "ERC-20 " : "ERC-721 ") : "";
  const known = meta[key];
  const readable = key.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const label = prefix + (known?.label ?? readable);
  return {
    label: label.charAt(0).toUpperCase() + label.slice(1),
    meaning: known?.meaning,
  };
}

export function formatBcccInput(value: number) {
  return Number(value.toPrecision(6)).toString();
}

export function signedBcccImpact(value: number) {
  return (value > 0 ? "+" : "") + value.toFixed(6);
}

export function describeBcccDecision(result: BcccScore) {
  const comparison = result.score === result.threshold ? "met" : result.alert ? "exceeded" : "was below";
  const decision = result.alert ? "The transaction was flagged for review." : "The transaction stayed below the alert threshold.";
  return "The model score of " + result.score.toFixed(6) + " " + comparison + " the cutoff of " + result.threshold.toFixed(6) + ". " + decision;
}
