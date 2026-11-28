import { Copy, Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { BcccExplanation } from "@/components/app/BcccExplanation";
import { downloadFile, RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { LiveWatchRow } from "@/lib/live-watch";
import { bcccRiskSignals, describeBcccRisk } from "@/lib/bccc-explanation";

const reasons = {
  outside_bccc: "This transaction is outside the available risk scoring coverage.",
  ambiguous_bccc: "Conflicting transaction records prevented a risk assessment.",
  bccc_block_mismatch: "The receipt and archived transaction record show different block numbers.",
};

const executionLabels = { success: "Succeeded", reverted: "Reverted", unknown: "Unavailable" };

export function executionLabel(row: LiveWatchRow) {
  return executionLabels[row.execution ?? "unknown"];
}

export function LiveScoreBadge({ row }: { row: LiveWatchRow }) {
  if (row.assessment.status === "unscored") return <RiskBadge level="none">Unscored</RiskBadge>;
  return row.assessment.score.alert
    ? <RiskBadge level="high">Alert</RiskBadge>
    : <RiskBadge level="low">Below threshold</RiskBadge>;
}

export function LiveTransactionInspector({
  row, onClose, onWatchAddress,
}: { row: LiveWatchRow | null; onClose: () => void; onWatchAddress?: ((address: string) => void) | undefined }) {
  async function copyHash(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      toast.success("Transaction hash copied");
    } catch {
      toast.error("Could not copy the transaction hash");
    }
  }

  return (
    <Sheet open={row !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      {row && (
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>Transaction details</SheetTitle>
            <SheetDescription className="break-all font-mono">{row.hash}</SheetDescription>
          </SheetHeader>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copyHash(row.hash)}>
              <Copy aria-hidden="true" />Copy hash
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={"https://etherscan.io/tx/" + row.hash} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />Open in Etherscan
              </a>
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile(
              "ethereum-" + row.hash + ".json",
              JSON.stringify(row, null, 2),
              "application/json",
            )}>
              <Download aria-hidden="true" />Download transaction summary
            </Button>
          </div>
          <div className="mt-5">
            <ReceiptDetails row={row} onWatchAddress={onWatchAddress} />
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}

function ReceiptDetails({ row, onWatchAddress }: { row: LiveWatchRow; onWatchAddress?: ((address: string) => void) | undefined }) {
  const { assessment, position, timestamp } = row;
  const { evidence } = assessment;
  const fields = [
    ["Block", position.blockNumber],
    ["Transaction index", position.transactionIndex],
    ["Mined at", timestamp === undefined ? "Unavailable" : new Date(timestamp * 1000).toLocaleString()],
    ["Execution status", executionLabel(row)],
    ["Value (wei)", evidence.features.value],
    ["Gas used", evidence.features.gas_used],
    ["Effective gas price (wei)", evidence.features.effective_gas_price],
    ["Gas cost (wei)", evidence.features.total_gas_cost],
    ["Receipt logs", evidence.logCount],
    ["Log topics", evidence.features.length_log],
  ];
  return (
    <div className="space-y-5">
      <div className="grid gap-3 text-sm">
        <div>
          <p className="mb-1 text-muted-foreground">From</p>
          <p className="break-all font-mono">{evidence.from}</p>
          {onWatchAddress && <Button className="mt-2" size="sm" variant="outline" onClick={() => onWatchAddress(evidence.from)}>Watch sender</Button>}
        </div>
        <div>
          <p className="mb-1 text-muted-foreground">To</p>
          <p className="break-all font-mono">{evidence.to ?? "Contract creation"}</p>
          {onWatchAddress && evidence.to && <Button className="mt-2" size="sm" variant="outline" onClick={() => onWatchAddress(evidence.to!)}>Watch recipient</Button>}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 border-y border-border py-4 text-sm">
        {fields.map(([label, value]) => (
          <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-all font-mono">{value}</dd></div>
        ))}
      </dl>
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Security assessment</h3>
          <LiveScoreBadge row={row} />
        </div>
        {assessment.status === "scored" ? (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              {describeBcccRisk(bcccRiskSignals(assessment.score.explanation), assessment.score.alert)}
            </p>
            <p className="text-sm text-muted-foreground">
              Risk score {assessment.score.score.toFixed(6)} · Alert threshold {assessment.score.threshold.toFixed(6)}
            </p>
            <BcccExplanation explanation={assessment.score.explanation} />
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            {reasons[assessment.reason]}
          </p>
        )}
      </section>
    </div>
  );
}
