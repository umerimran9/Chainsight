import type { FlowTransfer } from "./bybit-flow";

export const DIRECTIONAL_WIDTH = 962;
export const NODE_WIDTH = 166;
export const NODE_HEIGHT = 60;
export const X = { incoming: 12, sender: 260, recipient: 536, outgoing: 784 };
export const colors = { incoming: "#4386c4", center: "#9265c2", outgoing: "#188776" };

const LANE_GAP = 76;

export function directionalLayout(incomingCount: number, outgoingCount: number) {
  const height = Math.max(188, Math.max(incomingCount, outgoingCount) * LANE_GAP + 48);
  return { height, middle: Math.min(210, (height + 32) / 2) };
}

export function directionalLane(index: number) {
  return 76 + index * LANE_GAP;
}

export function directionalEdge(fromX: number, fromY: number, toX: number, toY: number) {
  const middle = (fromX + toX) / 2;
  return `M ${fromX} ${fromY} C ${middle} ${fromY}, ${middle} ${toY}, ${toX} ${toY}`;
}

export function amountLabel(row: FlowTransfer) {
  return [row.amount, row.asset_symbol || row.asset.split(" [")[0]].filter(Boolean).join(" ");
}
