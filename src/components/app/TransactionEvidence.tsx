import { Panel } from "@/components/app/ui-bits";
import { receiptFields } from "@/lib/transaction-evidence";
import type { BcccEvidence } from "@/lib/bccc";

export function TransactionEvidence({ evidence }: { evidence: BcccEvidence }) {
  return (
    <Panel title="Etherscan transaction details">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {receiptFields(evidence).map(([label, value]) => (
          <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-all font-mono">{value}</dd></div>
        ))}
      </dl>
    </Panel>
  );
}
