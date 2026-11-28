import type { FlowTransfer, walletConnections } from "./bybit-flow";

export const WALLET_FLOW_WIDTH = 760;
export const WALLET_RADIUS = 19;
const ROW_GAP = 108;
const COLUMNS = 4;
type Point = { x: number; y: number };
type Connection = ReturnType<typeof walletConnections>[number];

export function layoutWallets(connections: Connection[], anchor: FlowTransfer | undefined) {
  const wallets = [...new Set(connections.flatMap(({ from, to }) => [from, to]))];
  const center = [...new Set([anchor?.from.trim().toLowerCase(), anchor?.to.trim().toLowerCase()])]
    .filter((wallet): wallet is string => wallet !== undefined && wallets.includes(wallet));
  const featured = center.length ? center : wallets.slice(0, 1);
  const others = wallets.filter(wallet => !featured.includes(wallet));
  const topRows = Math.floor(Math.ceil(others.length / COLUMNS) / 2);
  const bottomRows = Math.ceil(others.length / COLUMNS) - topRows;
  const centerY = 112 + ROW_GAP * topRows;
  const positions = new Map<string, Point>();
  featured.forEach((wallet, index) => {
    positions.set(wallet, { x: featured.length === 1 ? WALLET_FLOW_WIDTH / 2 : 230 + index * 300, y: centerY });
  });
  for (let start = 0; start < others.length; start += COLUMNS) {
    const walletsInRow = others.slice(start, start + COLUMNS);
    const index = start / COLUMNS;
    const rowY = 112 + ROW_GAP * (index < topRows ? index : index + 1);
    const gap = WALLET_FLOW_WIDTH / (walletsInRow.length + 1);
    walletsInRow.forEach((wallet, column) => positions.set(wallet, { x: gap * (column + 1), y: rowY }));
  }
  return { positions, height: centerY + bottomRows * ROW_GAP + 75, centerY, featured };
}

export function arrowPath(source: Point, target: Point, reciprocal: boolean, centerY: number) {
  if (source === target) {
    const { x, y } = source;
    return {
      path: `M ${x - 11} ${y - 15} C ${x - 64} ${y - 100}, ${x + 64} ${y - 100}, ${x + 12} ${y - 17}`,
      label: { x, y: y - 83 },

    };
  }

  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const distance = Math.hypot(dx, dy);
  const bend = reciprocal ? Math.min(96, distance * 0.38) : 0;
  const control = { x: (source.x + target.x) / 2 + dy * bend / distance, y: (source.y + target.y) / 2 - dx * bend / distance };
  function clip(node: Point, inset: number) {
    const length = Math.hypot(control.x - node.x, control.y - node.y);
    return { x: node.x + (control.x - node.x) * inset / length, y: node.y + (control.y - node.y) * inset / length };
  }
  const start = clip(source, WALLET_RADIUS);
  const end = clip(target, WALLET_RADIUS + 2);
  // Keep diagonal labels away from the paired arrows and wallet labels in the center row.
  const sourceOffset = Math.abs(source.y - centerY);
  const targetOffset = Math.abs(target.y - centerY);
  const progress = !reciprocal && dx !== 0 && sourceOffset !== targetOffset
    ? (sourceOffset > targetOffset ? 0.3 : 0.7)
    : 0.5;
  const startWeight = (1 - progress) ** 2;
  const controlWeight = 2 * progress * (1 - progress);
  const endWeight = progress ** 2;
  return {
    path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,

    label: {
      x: start.x * startWeight + control.x * controlWeight + end.x * endWeight,
      y: start.y * startWeight + control.y * controlWeight + end.y * endWeight,
    },
  };
}

export function arrowLabel(connection: Connection) {
  if (connection.transfers.length !== 1) return connection.transfers.length + " transfers";
  const transfer = connection.transfers[0]!;
  const amount = Number(transfer.amount);
  const display = Number.isFinite(amount) ? amount.toLocaleString(undefined, { maximumSignificantDigits: 6 }) : transfer.amount;
  return [display, transfer.asset_symbol || transfer.asset.split(" [")[0]].filter(Boolean).join(" ");
}
