import type { BybitEvidenceRow } from "@/lib/bybit";
import { transferTime } from "@/lib/bybit-flow";
import { Button } from "@/components/ui/button";

const thorchainRouters = new Map([
  ["0xd37bbe5744d730a1d98d8dc97c42f0ca46ad7146", "https://dev.thorchain.org/concepts/fees.html"],
  ["0x3624525075b88b24ecc29ce226b0cec1ffcb6976", "https://dev.thorchain.org/architecture/adr-002-removeyggvaults.html"],
]);

function routerReference(transfer: BybitEvidenceRow) {
  if (!transfer.bridge_destination || (transfer.chain ?? "Ethereum").toLowerCase() !== "ethereum") return undefined;
  return thorchainRouters.get(transfer.to.toLowerCase());
}

function destinationChain(chain: string | null | undefined) {
  return chain?.toUpperCase() === "BTC" ? "Bitcoin" : chain;
}

export function AmlTransferDetails({ transfer }: { transfer: BybitEvidenceRow }) {
  const bridge = transfer.bridge_destination;
  const relatedSwap = transfer.swap_counterpart;
  const reference = routerReference(transfer);

  return <>
    <dl className="mt-3 grid gap-3 md:grid-cols-2">
      <div><dt className="text-muted-foreground">From</dt><dd className="break-all font-mono text-xs">{transfer.from}</dd></div>
      <div><dt className="text-muted-foreground">{reference ? "To (Ethereum router)" : "To"}</dt><dd className="break-all font-mono text-xs">{transfer.to}</dd></div>
      <div><dt className="text-muted-foreground">{bridge ? "Source amount" : "Amount"}</dt><dd>{transfer.amount} {transfer.asset}</dd></div>
      <div><dt className="text-muted-foreground">Time</dt><dd>{transferTime(transfer.timestamp)}</dd></div>
      <div><dt className="text-muted-foreground">{bridge ? "Source chain" : "Chain"}</dt><dd>{transfer.chain ?? "Ethereum"}</dd></div>
      <div><dt className="text-muted-foreground">Recorded relation</dt><dd className="capitalize">{transfer.relations.join(", ")}</dd></div>
    </dl>

    {bridge && (
      <section aria-label="Cross-chain details" className="mt-4 rounded-md border border-border bg-muted/30 p-3">
        <h5 className="font-semibold">Cross-chain details</h5>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Bridge provider</dt>
            <dd>{reference ? (
              <a className="text-primary underline underline-offset-2" href={reference} target="_blank" rel="noreferrer">THORChain</a>
            ) : "Unidentified"}</dd>
          </div>
          <div><dt className="text-muted-foreground">Intended destination chain</dt><dd>{destinationChain(bridge.chain) ?? "Unavailable"}</dd></div>
          <div><dt className="text-muted-foreground">Intended destination asset</dt><dd>{bridge.asset ?? "Unavailable"}</dd></div>
          <div><dt className="text-muted-foreground">Destination payout</dt><dd>Unverified</dd></div>
          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-muted-foreground">Intended recipient</dt>
            <dd className="break-all font-mono text-xs">{bridge.recipient ?? "Unavailable"}</dd>
          </div>
        </dl>
      </section>
    )}

    {relatedSwap && (
      <section aria-label="Swap details" className="mt-4 rounded-md border border-border bg-muted/30 p-3">
        <h5 className="font-semibold">Swap details</h5>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Related asset</dt><dd>{relatedSwap.asset ?? "Unavailable"}</dd></div>
          <div><dt className="text-muted-foreground">Recorded amount for related asset</dt><dd>{relatedSwap.amount ?? "Unavailable"}</dd></div>
          {relatedSwap.contract && (
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Related token contract</dt>
              <dd className="break-all font-mono text-xs">{relatedSwap.contract}</dd>
            </div>
          )}
        </dl>
      </section>
    )}
  </>;
}

export function LinkedBridgeTransfers({ transfers, selectedId, onSelect }: {
  transfers: BybitEvidenceRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!transfers.length) return null;
  return (
    <div className="my-4 flex flex-wrap items-center gap-2" role="group" aria-label="Linked cross-chain transfers">
      <span className="text-sm font-medium">Linked cross-chain transfers</span>
      {transfers.map(transfer => {
        const label = [transfer.id, routerReference(transfer) ? "THORChain" : null, destinationChain(transfer.bridge_destination?.chain)]
          .filter(Boolean).join(" · ");
        return (
          <Button key={transfer.id} size="sm" variant="outline" aria-pressed={selectedId === transfer.id}
            className="aria-pressed:border-primary" onClick={() => onSelect(transfer.id)}>
            {label}
          </Button>
        );
      })}
    </div>
  );
}
