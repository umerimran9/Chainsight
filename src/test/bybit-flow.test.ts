import { describe, expect, it } from "vitest";
import { chronological, focusSankey, relatedTransfers, type FlowTransfer } from "../lib/bybit-flow";

function row(id: number, from: string, to: string, timestamp: number, asset = "ETH"): FlowTransfer {
  return { id: "tx_" + id, hash: "0x" + id.toString(16).padStart(64, "0"), from, to, timestamp, asset, amount: "1", relations: [], depth: 0 };
}

describe("AML flow evidence", () => {
  it("follows the recorded direction and time without crossing assets", () => {
    const anchor = row(5, "sender", "recipient", 10);
    const incoming = row(1, "previous", "SENDER", 8);
    const outgoing = row(2, "RECIPIENT", "next", 12);
    const data = [anchor, outgoing, incoming, row(3, "recipient", "early", 9),
      row(4, "late", "sender", 11), row(6, "recipient", "different", 12, "USDC")];

    expect(relatedTransfers(data, anchor, "incoming")).toEqual([incoming]);
    expect(relatedTransfers(data, anchor, "outgoing")).toEqual([outgoing]);
    expect(relatedTransfers(data, anchor, "outgoing", [outgoing.id])).toEqual([]);
  });

  it("orders equal timestamps by numeric transfer ID", () => {
    expect(chronological([row(11, "a", "b", 2), row(2, "a", "b", 2)]).map((r) => r.id)).toEqual(["tx_2", "tx_11"]);
  });

  it("builds a connected one-hop Sankey from cyclic transfer events", () => {
    const seed = row(5, "a", "b", 10);
    const data = [
      row(1, "unrelated", "elsewhere", 7),
      row(2, "upstream", "a", 8),
      row(3, "UPSTREAM", "a", 9),
      row(4, "b", "a", 10),
      seed,
      row(6, "a", "b", 11),
      row(7, "b", "downstream", 12),
    ];
    const full = {
      asset: "ETH",
      mode: "events_for_cycles" as const,
      nodes: data.flatMap(({ from, to }) => [from, to].map((name) => ({ name, label: name, color: "gray" }))),
      links: data.map(({ id, amount }, index) => ({ source: 2 * index, target: 2 * index + 1, value: 1, id, amount, color: "gray" })),
    };

    const focused = focusSankey(full, data, seed);
    expect(focused?.links.map(({ id, source, target }) => [id, source, target])).toEqual([
      ["tx_5", 0, 1], ["tx_2", 2, 0], ["tx_3", 2, 0], ["tx_4", 3, 0], ["tx_7", 1, 4],
    ]);
    expect(focused?.nodes.map(({ name }) => name)).toEqual(["a", "b", "upstream", "b", "downstream"]);
    expect(full.links).toHaveLength(7);
  });
});
