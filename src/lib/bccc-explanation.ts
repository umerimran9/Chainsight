import type { BcccBatchReport, BcccScore } from "./bccc";

const meta: Record<string, { label: string; meaning: string }> = {
  length_to: { label: "Recipient address length", meaning: "the length of the recipient address recorded for this transaction" },
  gas_efficiency: { label: "Gas used relative to block activity", meaning: "the transaction’s gas use in relation to the cumulative gas use at its position in the block" },
  gas_price_ratio: { label: "Effective vs. listed gas price", meaning: "how the price paid per unit of gas compares with the transaction’s listed gas price" },
  log1p_token_transfer_amount: { label: "Token transfer amount", meaning: "the token transfer amount recorded for this transaction, represented on a log scale" },
  Name_Length: { label: "token name length", meaning: "how many characters the recorded token name has" },
  Symbol_Length: { label: "token symbol length", meaning: "how many characters the recorded token symbol has" },
  Unique_Chars_Name: { label: "variety of characters in token name", meaning: "how many distinct characters appear in the recorded token name" },
  Unique_Chars_Symbol: { label: "variety of characters in token symbol", meaning: "how many distinct characters appear in the recorded token symbol" },
  Name_Num_Words: { label: "token name word count", meaning: "how many words appear in the recorded token name" },
  Name_Num_Uppercase: { label: "capital letters in token name", meaning: "how many uppercase letters appear in the recorded token name" },
  Symbol_Num_Uppercase: { label: "capital letters in token symbol", meaning: "how many uppercase letters appear in the recorded token symbol" },
  Name_Lowercase_Count: { label: "lowercase letters in token name", meaning: "how many lowercase letters appear in the recorded token name" },
  Symbol_Lowercase_Count: { label: "lowercase letters in token symbol", meaning: "how many lowercase letters appear in the recorded token symbol" },
  Symbol_Is_Uppercase: { label: "uppercase token symbol", meaning: "whether the recorded token symbol is uppercase" },
  Is_Zero_Divisor: { label: "zero token decimals", meaning: "whether the recorded token divisor is zero" },
  Decimals_Above_10: { label: "token decimals above 10", meaning: "whether the recorded decimal precision exceeds 10" },
  Quantity_Is_Int: { label: "whole token quantity", meaning: "whether the recorded quantity has a fractional part" },
  value: { label: "Transaction value (wei)", meaning: "the amount of ETH in wei recorded for this transaction" },
  gas_used: { label: "Gas used", meaning: "the amount of gas consumed by the transaction" },
  effective_gas_price: { label: "Effective gas price (wei)", meaning: "the amount paid per unit of gas" },
  total_gas_cost: { label: "Total gas cost (wei)", meaning: "the total fee recorded for the transaction" },
  cumulative_gas_used: { label: "Cumulative gas used", meaning: "the total gas used in the block up to and including this transaction" },
  event_activity_flag: { label: "Event activity", meaning: "whether the receipt recorded event activity" },
  is_same_address: { label: "Same sender and recipient", meaning: "whether the sender and recipient matched" },
  length_log: { label: "Log topics", meaning: "the recorded length of the receipt’s event topics" },
  Name_Entropy: { label: "token name character diversity", meaning: "how varied the characters are in the token name recorded for this transaction" },
  Symbol_Entropy: { label: "token symbol character diversity", meaning: "how varied the characters are in the token symbol recorded for this transaction" },
  Name_Uppercase_Ratio: { label: "uppercase share of token name", meaning: "the share of characters in the stored token name that are uppercase" },
  Symbol_Contains_XYZ: { label: "X, Y, or Z in the token symbol", meaning: "whether the stored symbol includes X, Y, or Z" },
  TokenQuantity: { label: "raw token quantity", meaning: "the recorded token quantity before adjusting for token decimals" },
  Log_Quantity: { label: "raw token amount", meaning: "the recorded token amount before adjusting for token decimals" },
  Normalized_Quantity: { label: "normalized token quantity", meaning: "the token quantity scaled by its stored decimals" },
  Log_Normalized_Quantity: { label: "token amount after decimals", meaning: "the recorded amount after applying token decimals" },
  TokenDivisor: { label: "token decimals", meaning: "the stored decimals used to normalize the token quantity" },
};

export function bcccFeature(feature: string) {
  const match = /^(erc_20|erc_721)_(.+)$/.exec(feature);
  const key = match?.[2] ?? feature;
  const prefix = match ? (match[1] === "erc_20" ? "ERC-20 " : "ERC-721 ") : "";
  const known = meta[key];
  const spelling = /(?:Name|Symbol)/.test(key);
  const readable = key.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const label = prefix + (known?.label ?? readable);
  const meaning = known?.meaning ?? (match && spelling
    ? "a spelling pattern in the recorded token " + (/^Name/.test(key) || /_Name$/.test(key) ? "name" : "symbol")
    : undefined);
  let review = "Check the sender, recipient, and transaction receipt against the activity you expected.";
  if (match && spelling) {
    review = "Verify the token contract and confirm its name and symbol against a trusted source.";
  } else if (match || feature === "log1p_token_transfer_amount") {
    review = "Check the transfer events for the token contract, amount or NFT ID, and recipient.";
  } else if (key.includes("gas")) {
    review = "Compare gas used and the fee in the receipt with similar transactions of the same type.";
  } else if (key === "value") {
    review = "Check the ETH amount, sender, and recipient against the intended transfer.";
  } else if (key === "length_log" || key === "event_activity_flag") {
    review = "Review the contract’s event logs and the addresses that emitted them.";
  }
  return {
    label: label.charAt(0).toUpperCase() + label.slice(1),
    meaning,
    review,
    logScaled: /^(?:Log_|log1p_)/.test(key),
  };
}

export function formatBcccInput(value: number) {
  return Number(value.toPrecision(6)).toString();
}

export function signedBcccImpact(value: number) {
  return (value > 0 ? "+" : "") + value.toFixed(6);
}

export function describeBcccDecision(result: Pick<BcccScore, "score" | "threshold" | "alert">) {
  const score = result.score.toFixed(6);
  const threshold = result.threshold.toFixed(6);
  if (result.alert) return "Flagged for security review. The transaction risk score (" + score + ") met or exceeded the alert threshold (" + threshold + ").";
  return "The transaction risk score (" + score + ") fell below the alert threshold (" + threshold + ").";
}

export function bcccRiskSignals(explanation: BcccScore["explanation"], source: BcccScore["source"] | BcccBatchReport["source"] = "bccc_dataset") {
  const drivers = [...explanation.drivers]
    .filter(({ contribution }) => contribution !== 0)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const selected = drivers.slice(0, 3);
  const strongest = selected[0];
  if (strongest && selected.length === 3 && selected.every(({ contribution }) => contribution * strongest.contribution > 0)) {
    const opposite = drivers.find(({ contribution }) => contribution * strongest.contribution < 0);
    if (opposite) selected[2] = opposite;
  }
  return selected.map(driver => {
    const { label, meaning, review } = bcccFeature(driver.feature);
    return {
      feature: driver.feature,
      label,
      observation: meaning ? "This signal describes " + meaning + "." : source === "bccc_dataset"
        ? "This signal comes from the archived transaction data."
        : "This signal comes from the uploaded transaction data.",
      review,
      raised: driver.contribution > 0,
      impact: signedBcccImpact(driver.contribution),
    };
  });
}

export function describeBcccRisk(signals: ReturnType<typeof bcccRiskSignals>, alert: boolean) {
  const raised = signals.find(signal => signal.raised);
  const lowered = signals.find(signal => !signal.raised);
  const lead = alert ? raised ?? lowered : lowered ?? raised;
  if (!lead) {
    return alert
      ? "This transaction crossed the alert threshold. The report has no individual signals to highlight."
      : "This transaction stayed below the alert threshold. The report has no individual signals to highlight.";
  }

  const other = (lead.raised ? lowered : raised) ?? signals.find(signal => signal !== lead);
  const mainEffect = lead.raised ? "pushed the risk score up" : "brought the risk score down";
  const main = lead.label + " " + mainEffect + " by " + lead.impact.replace(/^[+-]/, "") + ".";
  const context = other
    ? " " + other.label + " " + (other.raised ? "raised" : "lowered") + " the score by " + other.impact.replace(/^[+-]/, "") + "."
    : "";
  const outcome = alert ? "The final score triggered a security review." : "The final score stayed below the alert threshold.";
  return main + context + " " + outcome;
}
