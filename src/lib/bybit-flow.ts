import type { BybitEvidence, BybitSankeyFlow } from "./bybit";

export type FlowTransfer = BybitEvidence["rows"][number];
export type FlowDirection = "incoming" | "outgoing";

export function chronological(rows: FlowTransfer[]) {
  return [...rows].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export function relatedTransfers(
  rows: FlowTransfer[], anchor: FlowTransfer, direction: FlowDirection, visited: readonly string[] = [],
) {
  const address = (direction === "incoming" ? anchor.from : anchor.to).toLowerCase();
  if (!address) return [];
  return chronological(rows.filter((row) => {
    if (row.id === anchor.id || visited.includes(row.id) || !row.from || !row.to || row.asset !== anchor.asset) return false;
    return direction === "incoming"
      ? row.to.toLowerCase() === address && row.timestamp <= anchor.timestamp
      : row.from.toLowerCase() === address && row.timestamp >= anchor.timestamp;
  }));
}

export function otherAddress(row: FlowTransfer, direction: FlowDirection) {
  return direction === "incoming" ? row.from.toLowerCase() : row.to.toLowerCase();
}

export function groupByCounterparty(rows: FlowTransfer[], direction: FlowDirection) {
  const groups = new Map<string, FlowTransfer[]>();
  for (const row of rows) {
    const address = otherAddress(row, direction);
    const existing = groups.get(address);
    if (existing) existing.push(row);
    else groups.set(address, [row]);
  }
  return [...groups].map(([address, transfers]) => ({ address, transfers }));
}

export function transferTime(timestamp: number) {
  const date = new Date(timestamp * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "Time unavailable";
}

export function focusSankey(
  full: BybitSankeyFlow, rows: FlowTransfer[], seed: FlowTransfer,
): BybitSankeyFlow | null {
  const seedLink = full.links.find((link) => link.id === seed.id);
  if (!seedLink) return null;

  const incoming = new Map(relatedTransfers(rows, seed, "incoming").map((row) => [row.id, row.from.toLowerCase()]));
  const outgoing = new Map(relatedTransfers(rows, seed, "outgoing").map((row) => [row.id, row.to.toLowerCase()]));
  const nodes: BybitSankeyFlow["nodes"] = [full.nodes[seedLink.source]!, full.nodes[seedLink.target]!];
  const links = [{ ...seedLink, source: 0, target: 1 }];
  const upstream = new Map<string, number>();
  const downstream = new Map<string, number>();

  function counterparty(address: string, node: BybitSankeyFlow["nodes"][number], side: Map<string, number>) {
    const position = side.get(address);
    if (position !== undefined) return position;
    side.set(address, nodes.length);
    return nodes.push(node) - 1;
  }

  for (const link of full.links) {
    const before = incoming.get(link.id);
    const after = outgoing.get(link.id);
    // A return transfer in the same second can match both directions. Draw it once.
    if (before && (!after || Number(link.id.slice(3)) < Number(seed.id.slice(3)))) {
      links.push({ ...link, source: counterparty(before, full.nodes[link.source]!, upstream), target: 0, color: "rgba(37,99,235,0.55)" });
    } else if (after) {
      links.push({ ...link, source: 1, target: counterparty(after, full.nodes[link.target]!, downstream), color: "rgba(5,150,105,0.55)" });
    }
  }
  return { asset: full.asset, mode: "shared_addresses", nodes, links };
}
