import { useMemo, useState, type ReactNode } from "react";
import { Download, ExternalLink } from "lucide-react";
import { BybitSankey } from "@/components/app/BybitSankey";
import { WalletFlowGraph } from "@/components/app/WalletFlowGraph";
import { AmlTransferDetails, LinkedBridgeTransfers } from "@/components/app/AmlTransferDetails";
import { DirectionalFlowGraph, TransferTimeline, TransferTree } from "@/components/app/BybitFlowViews";
import { downloadFile, Panel } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BybitEvidence } from "@/lib/bybit";
import { toCsv } from "@/lib/csv";
import { focusSankey } from "@/lib/bybit-flow";
import { useModuleState } from "@/lib/module-state";
import { shortAddr } from "@/lib/types";

function downloadEvidence(rows: BybitEvidence["rows"]) {
  const cells = rows.map(({ relations, bridge_destination, swap_counterpart, chain, asset_symbol, ...row }) => {
    const fields = {
      ...row, relations: relations.join(", "), chain: chain ?? "Ethereum", asset_symbol: asset_symbol ?? "",
      bridge_chain: bridge_destination?.chain ?? "", bridge_asset: bridge_destination?.asset ?? "",
      bridge_recipient: bridge_destination?.recipient ?? "", swap_asset: swap_counterpart?.asset ?? "",
      swap_amount: swap_counterpart?.amount ?? "", swap_contract: swap_counterpart?.contract ?? "",
    };
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [
      key, typeof value === "string" && /^\s*[=+\-@\t\r]/.test(value) ? "'" + value : value,
    ]));
  });
  downloadFile("bybit-evidence.csv", toCsv(cells));
}

export function AmlEvidencePanel({ evidence, caseKey, flagged, reportAction }: {
  evidence: BybitEvidence; caseKey: string; flagged?: boolean | undefined; reportAction?: ReactNode;
}) {
  const seed = evidence.rows.find((row) => row.relations.includes("seed"));
  const assets = useMemo(() => [...new Set(evidence.rows.map((row) => row.asset))].sort(), [evidence.rows]);
  const [asset, setAsset] = useModuleState(caseKey + ":asset", seed?.asset ?? assets[0] ?? "");
  const [selectedId, setSelectedId] = useModuleState<string | null>(caseKey + ":selected-evidence", seed?.id ?? null);
  const [centerId, setCenterId] = useModuleState<string | null>(caseKey + ":flow-center", null);
  const [showAllSankey, setShowAllSankey] = useModuleState(caseKey + ":sankey-show-all", false);
  const [sankeyReset, setSankeyReset] = useState(0);
  const activeAsset = assets.includes(asset) ? asset : assets[0] ?? "";
  const rows = useMemo(() => evidence.rows.filter((row) => row.asset === activeAsset), [evidence.rows, activeAsset]);
  const selected = evidence.rows.find((row) => row.id === selectedId);
  const linkedBridges = evidence.rows.filter(row => row.bridge_destination && row.id !== seed?.id);
  const anchor = rows.find((row) => row.id === centerId) ?? (seed?.asset === activeAsset ? seed : undefined) ?? rows[0];
  const allFlow = evidence.flows.find((candidate) => candidate.asset === activeAsset);
  const hasAddressCycle = allFlow?.mode === "events_for_cycles";
  const [view, setView] = useModuleState(caseKey + ":evidence-view", hasAddressCycle ? "wallet" : "graph");
  const focusedFlow = useMemo(() => allFlow && seed?.asset === activeAsset ? focusSankey(allFlow, rows, seed) : null, [activeAsset, allFlow, rows, seed]);
  const usingFullSankey = showAllSankey || !focusedFlow;
  const flow = usingFullSankey ? allFlow : focusedFlow;
  const canResetSankey = seed && evidence.flows.some((candidate) => candidate.links.some((link) => link.id === seed.id));
  const viewKey = caseKey + ":asset:" + activeAsset;

  function selectTransfer(id: string | null) {
    if (id === null) {
      setSelectedId(null);
      return;
    }
    const match = evidence.rows.find((row) => row.id === id);
    if (!match) return;
    setSelectedId(match.id);
    if (match.asset !== activeAsset) setAsset(match.asset);
  }

  function resetSankey() {
    if (!seed) return;
    setShowAllSankey(false);
    selectTransfer(seed.id);
    setSankeyReset((previous) => previous + 1);
  }

  const viewProps = { rows, selectedId, onSelect: selectTransfer, viewKey };

  return (
    <Panel className="mb-6" title="Bybit transfer evidence" action={
      <div className="flex flex-wrap justify-end gap-2">
        {reportAction}
        <Button size="sm" variant="outline" onClick={() => downloadEvidence(evidence.rows)}><Download />Export CSV</Button>
      </div>
    }>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {evidence.rows.length} transfer records. {evidence.missing_context} missing context files.{evidence.truncated && " Evidence was truncated."}
        </p>
        {assets.length > 0 && <label className="flex max-w-full items-center gap-2 text-sm">Asset
          <select className="max-w-full rounded border border-border bg-background p-1" value={activeAsset} onChange={(event) => {
            setAsset(event.target.value);
            if (selected?.asset !== event.target.value) setSelectedId(null);
          }}>
            {assets.map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>}
      </div>
      <Tabs value={view === "matrix" ? "graph" : view} onValueChange={setView}>
        <TabsList className="mb-3 h-auto flex-wrap justify-start">
          <TabsTrigger value="wallet">Wallet flow</TabsTrigger>
          <TabsTrigger value="graph">Flow graph</TabsTrigger>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="tree">Transfer tree</TabsTrigger>
          <TabsTrigger value="sankey">Sankey</TabsTrigger>
        </TabsList>
        <TabsContent value="wallet">
          <WalletFlowGraph {...viewProps} seed={seed?.asset === activeAsset ? seed : undefined} flagged={flagged} />
        </TabsContent>
        <TabsContent value="graph">
          {anchor && <DirectionalFlowGraph {...viewProps} anchor={anchor} viewKey={viewKey + ":" + anchor.id} />}
        </TabsContent>
        <TabsContent value="timeline"><TransferTimeline {...viewProps} /></TabsContent>
        <TabsContent value="tree">
          {anchor && <TransferTree {...viewProps} anchor={anchor} />}
        </TabsContent>
        <TabsContent value="sankey">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {usingFullSankey
                ? "Showing all " + (allFlow?.links.length ?? 0) + " chartable transfers for this asset."
                : "Showing " + focusedFlow?.links.length + " of " + allFlow?.links.length + " transfers around " + seed?.id + "."}
              {focusedFlow && seed && <span className="ml-2 font-medium text-foreground">{seed.amount} {seed.asset}</span>}
            </p>
            <div className="flex flex-wrap gap-2">
              {hasAddressCycle && <Button size="sm" variant="outline" onClick={() => setView("wallet")}>View wallet flow</Button>}
              {focusedFlow && <Button size="sm" variant="outline" onClick={() => setShowAllSankey(!usingFullSankey)}>
                {usingFullSankey ? "Focus on transaction" : "Show all transfers"}
              </Button>}
              {canResetSankey && <Button size="sm" variant="outline" onClick={resetSankey}>Reset to transaction</Button>}
            </div>
          </div>
          {flow ? <>
            <BybitSankey key={viewKey + ":" + usingFullSankey + ":" + sankeyReset} flow={flow} rows={rows}
              seedId={seed?.id} selectedId={selectedId} onSelectTransfer={selectTransfer} />
            <p className="mt-2 text-xs text-muted-foreground">Red shows the seed. Blue is upstream, green is downstream, and purple is parallel. Amber nodes have missing context.</p>
            {usingFullSankey && flow.mode === "events_for_cycles" && <p className="mt-1 text-xs text-muted-foreground">This view contains an address cycle. Each recorded transfer is displayed as its own band.</p>}
          </> : <p className="text-sm text-muted-foreground">No positive transfer amounts to chart for this asset.</p>}
        </TabsContent>
      </Tabs>

      <LinkedBridgeTransfers transfers={linkedBridges} selectedId={selectedId} onSelect={selectTransfer} />

      {selected && <section aria-label="Selected evidence transfer" className="my-4 rounded-md border border-border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Selected transfer {selected.id}</h4>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={anchor?.id === selected.id} onClick={() => setCenterId(selected.id)}>Center graph and tree here</Button>
            {centerId && seed && <Button size="sm" variant="outline" onClick={() => {
              setCenterId(null);
              selectTransfer(seed.id);
            }}>Center on seed</Button>}
            <Button size="sm" variant="outline" asChild>
              <a href={"#" + selected.id}>Show in evidence table</a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={"https://etherscan.io/tx/" + selected.hash} target="_blank" rel="noreferrer">Open in Etherscan</a>
            </Button>
          </div>
        </div>
        <AmlTransferDetails transfer={selected} />
      </section>}

      <div role="region" aria-label="Transaction evidence" tabIndex={0}
        className="my-4 max-h-[min(28rem,65vh)] overflow-auto scroll-pt-8 rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <table className="w-full min-w-[36rem] text-left text-xs">
          <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
            <tr className="border-b border-border"><th scope="col" className="py-2">Evidence</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Amount</th><th scope="col">Asset</th><th scope="col">Relation</th></tr>
          </thead>
          <tbody>{evidence.rows.map((row) => <tr key={row.id} id={row.id} data-selected={selected?.id === row.id}
            className="border-t border-border target:bg-muted data-[selected=true]:bg-muted">
            <td className="py-2 font-mono">
              <div className="flex items-center gap-2">
                <button type="button" aria-label={"Select evidence " + row.id} aria-pressed={selected?.id === row.id}
                  className="text-primary underline-offset-4 hover:underline aria-pressed:font-semibold" onClick={() => selectTransfer(row.id)}>{row.id}</button>
                <a className="text-muted-foreground hover:text-primary" aria-label={"Open " + row.id + " on Etherscan"}
                  href={"https://etherscan.io/tx/" + row.hash} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" /></a>
              </div>
            </td>
            <td title={row.from}>{shortAddr(row.from)}</td><td title={row.to}>{shortAddr(row.to)}</td><td>{row.amount}</td><td>{row.asset}</td><td>{row.relations.join(", ")}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>
  );
}
