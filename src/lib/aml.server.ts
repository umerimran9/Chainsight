import { getAddressTransfers, getTransactionTransfers } from "./etherscan.server";
import { amlScore } from "./models.server";
import type { AmlTrace, FlowEdge } from "./types";

const MAX_BLOCKS = 50_000;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

function position(a: FlowEdge, b: FlowEdge) {
  return a.blockNumber - b.blockNumber || a.transactionIndex - b.transactionIndex;
}

function assetName(asset: string) {
  return asset === "tokens" ? "ERC-20" : asset === "ETH" ? asset : `ERC-20 ${asset}`;
}

export async function traceAml(query: string): Promise<AmlTrace> {
  const isHash = /^0x[a-f0-9]{64}$/.test(query);
  if (!isHash && !/^0x[a-f0-9]{40}$/.test(query)) {
    throw new Error("Enter an Ethereum transaction hash or address.");
  }
  const issues = new Set<string>();
  const transfers = new Map<string, FlowEdge>();
  const depths = new Map<string, number>();
  let root = query;
  let seedStatus: AmlTrace["seedStatus"];
  let frontier: FlowEdge[];

  if (isHash) {
    const seed = await getTransactionTransfers(query);
    if (!seed) throw new Error("Transaction hash was not found on Ethereum mainnet.");
    root = seed.root;
    seedStatus = seed.status;
    seed.issues.forEach((issue) => issues.add(issue));
    frontier = seed.edges;
  } else {
    const assets = ["ETH", "tokens"] as const;
    const histories = await Promise.allSettled([getAddressTransfers(query, 60, "ETH"), getAddressTransfers(query, 60, "tokens")]);
    if (histories.every((history) => history.status === "rejected")) {
      const first = histories[0];
      throw new Error(first.status === "rejected" && first.reason instanceof Error ? first.reason.message : "Address history is currently unavailable.");
    }
    const recent: FlowEdge[] = [];
    histories.forEach((history, index) => {
      const asset = assets[index]!;
      if (history.status === "rejected") {
        issues.add(`${assetName(asset)} history is unavailable for ${root}.`);
        return;
      }
      if (history.value.capped) issues.add(`Only the latest 60 ${assetName(asset)} rows were checked for ${root}.`);
      recent.push(...history.value.edges);
    });
    recent.sort((a, b) => position(b, a));
    const inbound = recent.filter((edge) => edge.to === root && edge.from !== root);
    const outbound = recent.filter((edge) => edge.from === root);
    if (inbound.length > 6 || outbound.length > 6) issues.add("The wallet view shows up to six recent incoming and six recent outgoing transfers.");
    for (const edge of inbound.slice(0, 6)) {
      transfers.set(edge.id, edge);
      depths.set(edge.from, -1);
    }
    frontier = outbound.slice(0, 6);
  }

  depths.set(root, 0);
  for (const edge of frontier) {
    transfers.set(edge.id, edge);
    if (!depths.has(edge.from)) depths.set(edge.from, 0);
    if (edge.to !== root) depths.set(edge.to, 1);
  }

  const firstEdge = frontier[0];
  const lastBlock = isHash && firstEdge ? firstEdge.blockNumber + MAX_BLOCKS : undefined;
  const explored = new Set<string>();
  const limits = [{ addresses: 5, transfers: 4 }, { addresses: 3, transfers: 3 }];
  for (const [hop, limit] of limits.entries()) {
    const branches = new Map<string, FlowEdge>();
    for (const arrival of [...frontier].sort(position)) {
      const key = `${arrival.to}:${arrival.asset}`;
      if (arrival.to !== ZERO_ADDRESS && arrival.to !== root && !explored.has(key) && !branches.has(key)) branches.set(key, arrival);
    }
    if (!branches.size) break;
    if (branches.size > limit.addresses) issues.add(`Hop ${hop + 2} reached its address and asset branch limit.`);
    const children = await Promise.all([...branches].slice(0, limit.addresses).map(async ([key, arrival]) => {
      explored.add(key);
      const { to, asset, blockNumber } = arrival;
      try {
        const history = await getAddressTransfers(to, 40, asset, { start: blockNumber, end: lastBlock ?? blockNumber + MAX_BLOCKS });
        if (history.capped) issues.add(`${assetName(asset)} history for ${to} reached the 40-row limit.`);
        const after = history.edges.filter((edge) => edge.from === to && position(edge, arrival) > 0).sort(position);
        if (after.length > limit.transfers) issues.add(`Hop ${hop + 2} reached its transfer limit for ${to}.`);
        return after.slice(0, limit.transfers);
      } catch {
        issues.add(`${assetName(asset)} history is unavailable for ${to} at hop ${hop + 2}.`);
        return [];
      }
    }));
    frontier = [];
    for (const edge of children.flat()) {
      if (transfers.has(edge.id)) continue;
      transfers.set(edge.id, edge);
      if (!depths.has(edge.to)) depths.set(edge.to, hop + 2);
      frontier.push(edge);
    }
  }

  const edges = [...transfers.values()].sort(position);
  const report = edges.length ? await amlScore(root, edges, depths) : null;
  return { query, ...(seedStatus ? { seedStatus } : {}), issues: [...issues].sort(), report };
}
