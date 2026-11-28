import { afterEach, expect, it, vi } from "vitest";
import { diveLabel, diveQuery, type DiveReport } from "@/lib/dive";
import { scanContract } from "@/lib/models.server";

const input = { code: "pragma solidity ^0.8.20;\r\ncontract Counter {}\r\n", filename: "7.sol" };
const labels: DiveReport["predictions"][number]["label"][] = [
  "Reentrancy", "Access Control", "Arithmetic", "Unchecked Return Values", "DoS", "Bad Randomness", "Front Running", "Time manipulation",
];
const report: DiveReport = {
  status: "success", mode: "known_dive_contract", contract_id: 7, split: "test",
  match_method: "verified numeric filename and SHA-256", model: "0.4 TF-IDF LR + 0.6 LightGBM PRE",
  unknown_pre_categories: [], potentially_vulnerable: true,
  predictions: labels.map((label) => ({
    label, tfidf_probability: 0.7, lightgbm_probability: 0.5, hybrid_probability: 0.58,
    threshold: label === "DoS" ? 0.5 : 0.7, detected: label === "DoS",
  })),
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("preserves source and filename when calling the DIVE endpoint", async () => {
  vi.stubEnv("DIVE_API_URL", "http://dive.test/");
  vi.stubEnv("DIVE_API_KEY", "fixture-key");
  vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
    expect(url).toBe("http://dive.test/score/contract");
    expect(new Headers(options.headers).get("authorization")).toBe("Bearer fixture-key");
    expect(JSON.parse(String(options.body))).toEqual(input);
    return Response.json(report);
  }));
  expect(diveQuery.parse(input)).toEqual(input);
  const response = await scanContract(input);
  expect(response.result?.predictions.filter((row) => row.detected).map((row) => diveLabel(row.label))).toEqual(["Denial of Service"]);
  expect(diveLabel("Time manipulation")).toBe("Time Manipulation");
  expect(response.result?.predictions.find((row) => row.label === "DoS")?.threshold).toBe(0.5);
});

it("rejects incomplete or inconsistent model responses", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...report, predictions: report.predictions.slice(0, 7) })));
  expect(await scanContract(input)).toMatchObject({ result: null, error: expect.stringContaining("unavailable") });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...report, predictions: report.predictions.map((row) => ({ ...row, detected: true })) })));
  expect(await scanContract(input)).toMatchObject({ result: null, error: expect.stringContaining("unavailable") });
});

it("returns a coverage error for a source outside DIVE and asks for the filename on ambiguous matches", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: { code: "outside_dive" } }, { status: 404 })));
  expect(await scanContract(input)).toMatchObject({ result: null, error: expect.stringContaining("outside the scanner’s coverage") });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: { code: "ambiguous_dive" } }, { status: 409 })));
  expect(await scanContract(input)).toMatchObject({ result: null, error: expect.stringContaining("numeric filename") });
});
