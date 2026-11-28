import { useId, useMemo } from "react";
import { TransferList, activateSvg } from "@/components/app/BybitFlowViews";
import { RiskBadge } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { walletConnectionKey, walletConnections, type FlowTransfer } from "@/lib/bybit-flow";
import { WALLET_FLOW_WIDTH, WALLET_RADIUS, arrowLabel, arrowPath, layoutWallets } from "@/lib/wallet-flow-layout";
import { useModuleState } from "@/lib/module-state";
import { shortAddr } from "@/lib/types";

export function WalletFlowGraph({ rows, seed, selectedId, onSelect, viewKey, flagged }: {
  rows: FlowTransfer[];
  seed: FlowTransfer | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
  viewKey: string;
  flagged?: boolean | undefined;
}) {
  const marker = useId();
  const [openId, setOpenId] = useModuleState<string | null>(viewKey + ":wallet-connection", null);
  const connections = useMemo(() => walletConnections(rows), [rows]);
  const graph = useMemo(() => layoutWallets(connections, seed ?? rows[0]), [connections, rows, seed]);
  const ids = new Set(connections.map(({ id }) => id));
  const open = connections.find(connection => connection.id === openId);

  if (!connections.length) return <p className="text-sm text-muted-foreground">No transfers with both addresses recorded are available.</p>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {flagged !== undefined && <RiskBadge level={flagged ? "high" : "none"}>{flagged ? "Flagged for review" : "Not flagged"}</RiskBadge>}
        <p className="text-sm text-muted-foreground">Select an arrow to inspect the transfers in that direction.</p>
        {seed && <p className="text-sm text-muted-foreground"><span className="font-medium text-primary">Highlighted arrow</span> contains {seed.id}.</p>}
      </div>
      <div className="max-h-[32rem] overflow-auto rounded-md border border-border bg-muted/25 focus-visible:ring-2 focus-visible:ring-ring"
        role="region" tabIndex={0} aria-label="Interactive wallet flow">
        <svg viewBox={`0 0 ${WALLET_FLOW_WIDTH} ${graph.height}`} className="block h-auto w-full min-w-[40rem]"
          role="group" aria-label="Wallet addresses and transfer directions">
          <defs>
            <marker id={marker + "-tip"} viewBox="0 0 8 8" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse"
              refX="7" refY="4" orient="auto">
              <path d="M0 0 L8 4 L0 8 Z" fill="context-stroke" />
            </marker>
          </defs>
          {connections.map(connection => {
            const { id, from, to, transfers } = connection;
            const { path, label } = arrowPath(graph.positions.get(from)!, graph.positions.get(to)!,
              ids.has(walletConnectionKey(to, from)), graph.centerY);
            const includesSeed = transfers.some(transfer => transfer.id === seed?.id);
            const expanded = id === open?.id;
            const selected = transfers.some(transfer => transfer.id === selectedId);
            const color = includesSeed ? "var(--primary)" : "var(--muted-foreground)";
            const caption = arrowLabel(connection);
            const action = () => {
              setOpenId(id);
              if (transfers.length === 1) onSelect(transfers[0]!.id);
            };
            return (
              <g key={id} {...activateSvg(action)} className="group cursor-pointer outline-none"
                aria-expanded={expanded} aria-label={`Inspect ${transfers.length} ${transfers.length === 1 ? "transfer" : "transfers"} from ${from} to ${to}`}>
                <title>{shortAddr(from)} to {shortAddr(to)} · {caption}</title>
                <path d={path} fill="none" stroke="transparent" strokeWidth={18} />
                <path d={path} fill="none" stroke={color} strokeWidth={includesSeed || expanded || selected ? 3 : 2}
                  markerEnd={`url(#${marker}-tip)`} className="group-focus-visible:stroke-[4px] group-hover:stroke-[4px]" />
                {(connections.length <= 12 || includesSeed || expanded) &&
                  <text x={label.x} y={label.y - 5} textAnchor="middle" fontSize={13} fontWeight={600} paintOrder="stroke"
                    stroke="var(--background)" strokeWidth={5} strokeLinejoin="round" fill={color}>
                    {caption}
                  </text>}
              </g>
            );
          })}
          {[...graph.positions].map(([address, { x, y }]) => (
            <g key={address} data-wallet-address={address}>
              <title>{address}</title>
              <circle cx={x} cy={y} r={WALLET_RADIUS} fill="var(--card)"
                stroke={graph.featured.includes(address) ? "var(--primary)" : "var(--muted-foreground)"} strokeWidth={2} />
              <path d={`M ${x - 7} ${y - 4} h14 v9 h-14 z M ${x + 3} ${y} h2`} fill="none" stroke="var(--foreground)" strokeWidth={1.5}
                strokeLinejoin="round" strokeLinecap="round" />
              <text x={x} y={y + WALLET_RADIUS + 21} textAnchor="middle" fontSize={13} fill="var(--foreground)" className="font-mono">
                {shortAddr(address)}
              </text>
            </g>
          ))}
        </svg>
      </div>
      {open && <section aria-label="Transfers on this connection" className="rounded-md border border-border p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold"><span title={open.from}>{shortAddr(open.from)}</span> → <span title={open.to}>{shortAddr(open.to)}</span></h4>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpenId(null)}>Close transfers</Button>
        </div>
        <TransferList rows={open.transfers} selectedId={selectedId} onSelect={onSelect} />
      </section>}
    </div>
  );
}
