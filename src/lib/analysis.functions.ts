import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bcccBatchQuery, bcccQuery, bcccReplayQuery } from "./bccc";
import { bybitQuery, bybitTransferQuery } from "./bybit";
import { diveQuery } from "./dive";
import { getAddressTxs, getNextWatchedTransaction } from "./etherscan.server";
import { watchQuery } from "./live-watch";
import { getBcccReplayPosition, assessLiveBccc, scoreBcccFeatureBatch, getBybitEvidence, getBybitReport, inspectBcccEvidence, scanBccc, scanContract, scoreBybit, scoreNextBcccReplay, scoreTxs } from "./models.server";
import type { Tx } from "./types";

const addr = z.string().trim().regex(/^0x[a-fA-F0-9]{40}$/, "Enter a valid Ethereum address");
const txSchema = z.object({
  hash: z.string(), from: z.string(), to: z.string(), value: z.number(), gasPrice: z.number(),
  gasUsed: z.number(), timeStamp: z.number(), isError: z.boolean(), input: z.string(),
});

export const scoreAddress = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ address: addr, limit: z.number().min(5).max(200) }).parse(d))
  .handler(async ({ data }) => {
    try {
      const txs = await getAddressTxs(data.address.toLowerCase(), data.limit);
      return { ...(await scoreTxs(txs)), error: null as string | null };
    } catch (e) {
      console.error(e);
      return { results: [], source: "heuristic" as const, error: (e as Error).message };
    }
  });

export const scoreTransactions = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ transactions: z.array(txSchema).max(5000) }).parse(d))
  .handler(async ({ data }) => scoreTxs(data.transactions as Tx[]));

export const scoreBcccBatch = createServerFn({ method: "POST" })
  .validator((input) => bcccBatchQuery.parse(input))
  .handler(({ data }) => scoreBcccFeatureBatch(data));

export const nextBcccReplay = createServerFn({ method: "POST" })
  .validator((input) => bcccReplayQuery.parse(input))
  .handler(({ data }) => scoreNextBcccReplay(data.cursor));

export const scoreBcccHash = createServerFn({ method: "POST" })
  .validator((input) => bcccQuery.parse(input))
  .handler(({ data }) => scanBccc(data.hash));

export const getBcccEvidence = createServerFn({ method: "POST" })
  .validator((input) => bcccQuery.parse(input))
  .handler(({ data }) => inspectBcccEvidence(data.hash));

export const nextVerifiedBcccTransaction = createServerFn({ method: "POST" })
  .validator((input) => bcccReplayQuery.parse(input))
  .handler(async ({ data }) => {
    const { result, error } = await getBcccReplayPosition(data.cursor);
    if (!result) return { total: null, row: null, error: error ?? "The Ethereum transaction feed is unavailable.", canSkip: false };
    const { entry, total } = result;
    if (!entry) return { total, row: null, error: null, canSkip: false };
    try {
      const verified = await assessLiveBccc(entry.hash, entry.position);
      return { total, row: { ...entry, ...verified }, error: null, canSkip: false };
    } catch (error) {
      return { total, row: null, error: error instanceof Error ? error.message : "Etherscan verification failed.", canSkip: true };
    }
  });

export const pollLiveTransactions = createServerFn({ method: "POST" })
  .validator((input) => watchQuery.parse(input))
  .handler(async ({ data }) => {
    try {
      const next = await getNextWatchedTransaction(data);
      if (!next.transaction) return { cursor: next.cursor, row: null, error: null };
      const result = await assessLiveBccc(next.transaction.hash, next.transaction.position);
      return { cursor: next.cursor, row: { ...next.transaction, ...result }, error: null };
    } catch (error) {
      return { cursor: data.cursor, row: null, error: error instanceof Error ? error.message : "The live watch could not fetch the next transaction." };
    }
  });

export const scanContractCode = createServerFn({ method: "POST" })
  .validator((input) => diveQuery.parse(input))
  .handler(({ data }) => scanContract(data));

export const scoreAml = createServerFn({ method: "POST" })
  .validator((input) => bybitQuery.parse(input))
  .handler(({ data }) => scoreBybit(data));

export const getAmlEvidence = createServerFn({ method: "POST" })
  .validator((input) => bybitTransferQuery.parse(input))
  .handler(({ data }) => getBybitEvidence(data));

export const generateAmlReport = createServerFn({ method: "POST" })
  .validator((input) => bybitTransferQuery.parse(input))
  .handler(({ data }) => getBybitReport(data));
