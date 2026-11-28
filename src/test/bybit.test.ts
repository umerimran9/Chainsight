import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bybitQuery } from "@/lib/bybit";
import { getBybitEvidence, getBybitReport, scoreBybit } from "@/lib/models.server";

const hash = `0x${"a".repeat(64)}`;
const transfer = { query: hash, day: "first", edge_id: "439241" } as const;
const prediction = {
  day: "first", edge_id: "439241", hash, transaction_type: "direct_eth_transfer",
  pred_label: 1, prob_1: 0.9997321963310242, split: "test", model_family: "GraphSAGE",
};

describe("Bybit AML bridge", () => {
  beforeEach(() => {
    vi.stubEnv("BYBIT_API_URL", "http://bybit.test/");
    vi.stubEnv("BYBIT_API_KEY", "fixture-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("accepts full Ethereum transaction hashes and rejects transfer IDs and addresses", () => {
    expect(bybitQuery.parse({ query: `  ${hash.toUpperCase()}  ` }).query).toBe(hash);
    expect(bybitQuery.safeParse({ query: "439241" }).success).toBe(false);
    expect(bybitQuery.safeParse({ query: `0x${"a".repeat(40)}` }).success).toBe(false);
    expect(bybitQuery.safeParse({ query: `${hash}0` }).success).toBe(false);
  });

  it("sends the original query to Bybit and keeps all transfer predictions", async () => {
    const second = { ...prediction, edge_id: "439242", pred_label: 0, prob_1: 0.001 };
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toBe("http://bybit.test/score/aml");
      expect(new Headers(options.headers).get("authorization")).toBe("Bearer fixture-key");
      expect(JSON.parse(String(options.body))).toEqual({ query: hash });
      return Response.json({ predictions: [prediction, second], gemini_available: true });
    });
    vi.stubGlobal("fetch", fetch);
    await expect(scoreBybit({ query: hash })).resolves.toMatchObject({ error: null, result: { predictions: [prediction, second] } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports uncovered queries without a fallback prediction", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: { code: "outside_coverage" } }, { status: 404 })));
    await expect(scoreBybit({ query: hash })).resolves.toEqual({ error: expect.stringContaining("No eligible transfer"), result: null });
  });

  it("rejects invalid and unreachable service responses without assigning a score", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ predictions: [{ ...prediction, prob_1: 2 }], gemini_available: false })));
    await expect(scoreBybit({ query: hash })).resolves.toEqual({ error: expect.stringContaining("unavailable"), result: null });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Connection refused"); }));
    await expect(scoreBybit({ query: hash })).resolves.toEqual({ error: expect.stringContaining("unavailable"), result: null });
  });

  it("reports a Gemini deadline separately from an unavailable AML engine", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: { code: "gemini_timed_out" } }, { status: 504 })));
    await expect(getBybitReport(transfer)).resolves.toEqual({ error: expect.stringContaining("Gemini timed out"), result: null });
  });

  it("requests the selected transfer's evidence and surfaces Gemini errors separately", async () => {
    const evidence = {
      rows: [], missing_context: 2, truncated: false, limitations: [], focused_flows: null,
      flows: [{
        asset: "ETH [eth]", mode: "shared_addresses",
        nodes: [{ name: "Sender", label: "Sender", color: "#64748b" }, { name: "Recipient", label: "Recipient", color: "#d97706" }],
        links: [{ source: 0, target: 1, value: 3.16, id: "tx_439241", amount: "3.16", color: "rgba(220,38,38,0.8)" }],
      }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
      expect(JSON.parse(String(options.body))).toEqual(transfer);
      if (url.endsWith("/evidence")) return Response.json(evidence);
      expect(url).toBe("http://bybit.test/score/aml/report");
      return Response.json({ detail: { code: "gemini_unavailable" } }, { status: 502 });
    }));
    await expect(getBybitEvidence(transfer)).resolves.toEqual({ error: null, result: evidence });
    await expect(getBybitReport(transfer)).resolves.toEqual({ error: expect.stringContaining("Gemini could not"), result: null });
  });
});
