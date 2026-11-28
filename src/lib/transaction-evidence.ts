import type { BcccEvidence } from "./bccc";

export function receiptFields(evidence: BcccEvidence) {
  return [
    ["Block", evidence.blockNumber],
    ["Gas used", evidence.features.gas_used],
    ["From", evidence.from],
    ["To", evidence.to ?? "Contract creation"],
    ["Value (wei)", evidence.features.value],
    ["Gas cost (wei)", evidence.features.total_gas_cost],
    ["Receipt logs", String(evidence.logCount)],
    ["Receipt log topics", evidence.features.length_log],
  ] as const;
}
