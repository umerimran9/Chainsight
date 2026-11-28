import type { Content } from "pdfmake/interfaces";
import type { BybitEvidence } from "./bybit";
import { groupDirectionalTransfers, type FlowDirection, type FlowTransfer } from "./bybit-flow";
import {
  DIRECTIONAL_WIDTH, NODE_HEIGHT, NODE_WIDTH, X, amountLabel, colors, directionalEdge, directionalLane, directionalLayout,
} from "./directional-flow-layout";
import { shortAddr } from "./types";

const LANES_PER_DIAGRAM = 6;

function escapeText(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function chartAmount(row: FlowTransfer) {
  const label = amountLabel(row);
  const amount = Number(row.amount);
  if (label.length <= 18 || !row.amount.trim() || !Number.isFinite(amount)) return label;
  const compact = Number(amount.toPrecision(7));
  const symbol = row.asset_symbol || row.asset.split(" [")[0];
  return (compact === amount ? "" : "\u2248 ") + compact + (symbol ? " " + symbol : "");
}

function node(address: string, x: number, y: number, role: keyof typeof colors, caption: string, amount: string) {
  const compactAmount = amount.length > 18 ? amount.slice(0, 16) + "\u2026" : amount;
  return `<rect x="${x}" y="${y - NODE_HEIGHT / 2}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}"
    rx="6" fill="#ffffff" stroke="${colors[role]}" stroke-width="2" />
    <text x="${x + 9}" y="${y - 11}" font-size="14" fill="#526576">${escapeText(shortAddr(address))}</text>
    <text x="${x + 9}" y="${y + 6}" font-size="17" fill="#182738">${escapeText(caption)}</text>
    <text x="${x + 9}" y="${y + 22}" font-size="14" fill="#182738">${escapeText(compactAmount)}</text>`;
}

function edge(fromX: number, fromY: number, toX: number, toY: number, role: keyof typeof colors) {
  return `<path d="${directionalEdge(fromX, fromY, toX - 2, toY)}" fill="none" stroke="${colors[role]}"
    stroke-width="${role === "center" ? 4 : 2.5}" ${role === "incoming" ? 'stroke-dasharray="6 4"' : ""} />
    <polygon points="${toX - 9},${toY - 4} ${toX},${toY} ${toX - 9},${toY + 4}" fill="${colors[role]}" />`;
}

const headings = [
  [X.incoming, "Upstream senders"],
  [X.sender, "Center sender"],
  [X.recipient, "Center recipient"],
  [X.outgoing, "Downstream recipients"],
] as const;

export function amlFundFlowContent(evidence: BybitEvidence): Content[] {
  const anchor = evidence.rows.find(row => row.relations.includes("seed") && row.from && row.to)
    ?? evidence.rows.find(row => row.from && row.to);
  if (!anchor) return [];

  const rows = evidence.rows.filter(row => row.asset === anchor.asset);
  const { upstream, downstream } = groupDirectionalTransfers(rows, anchor);
  const amount = amountLabel(anchor);
  const chartAnchorAmount = chartAmount(anchor);
  const diagrams: Content[] = [];
  const diagramCount = Math.max(1, Math.ceil(Math.max(upstream.length, downstream.length) / LANES_PER_DIAGRAM));
  for (let index = 0; index < diagramCount; index++) {
    const start = index * LANES_PER_DIAGRAM;
    const incoming = upstream.slice(start, start + LANES_PER_DIAGRAM);
    const outgoing = downstream.slice(start, start + LANES_PER_DIAGRAM);
    const { height, middle } = directionalLayout(incoming.length, outgoing.length);

    function branches(groups: typeof upstream, direction: FlowDirection) {
      const isIncoming = direction === "incoming";
      const x = isIncoming ? X.incoming : X.outgoing;
      return groups.map(({ address, transfers }, index) => {
        const y = directionalLane(index);
        const single = transfers.length === 1 ? transfers[0] : undefined;
        return (isIncoming
          ? edge(x + NODE_WIDTH, y, X.sender, middle, direction)
          : edge(X.recipient + NODE_WIDTH, middle, x, y, direction))
          + node(address, x, y, direction, single?.id ?? transfers.length + " transfers", single ? chartAmount(single) : "");
      }).join("");
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${DIRECTIONAL_WIDTH}" height="${height}" viewBox="0 0 ${DIRECTIONAL_WIDTH} ${height}">
      <rect width="${DIRECTIONAL_WIDTH}" height="${height}" rx="8" fill="#f3f6f7" />
      <g font-size="15" fill="#526576" text-anchor="middle">
        ${headings.map(([x, label]) => `<text x="${x + NODE_WIDTH / 2}" y="23">${label}</text>`).join("")}
      </g>
      ${branches(incoming, "incoming")}${branches(outgoing, "outgoing")}
      ${edge(X.sender + NODE_WIDTH, middle, X.recipient, middle, "center")}
      ${node(anchor.from, X.sender, middle, "center", anchor.id, chartAnchorAmount)}
      ${node(anchor.to, X.recipient, middle, "center", "Received", chartAnchorAmount)}
    </svg>`;

    diagrams.push({
      unbreakable: true,
      margin: [0, 0, 0, 10],
      stack: [
        { text: index ? "Fund flow continued" : "Fund flow", style: "section", headlineLevel: 1 },
        { text: anchor.asset, style: "meta", wordBreak: "break-all", margin: [0, 0, 0, 5] },
        { svg, fit: [515, 420], margin: [0, 0, 0, 5] },
        { text: "Center transfer " + anchor.id + " | " + amount, style: "meta" },
      ],
    });
  }
  return diagrams;
}
