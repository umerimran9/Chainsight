import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bybitQuery, bybitTransferQuery } from "./bybit";
import { getAddressTxs } from "./etherscan.server";
import { getBybitEvidence, getBybitReport, scanContract, scoreBybit, scoreTxs } from "./models.server";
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

export const scanContractCode = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ code: z.string().min(10).max(200000) }).parse(d))
  .handler(async ({ data }) => scanContract(data.code));

export const scoreAml = createServerFn({ method: "POST" })
  .validator((input) => bybitQuery.parse(input))
  .handler(({ data }) => scoreBybit(data));

export const getAmlEvidence = createServerFn({ method: "POST" })
  .validator((input) => bybitTransferQuery.parse(input))
  .handler(({ data }) => getBybitEvidence(data));

export const generateAmlReport = createServerFn({ method: "POST" })
  .validator((input) => bybitTransferQuery.parse(input))
  .handler(({ data }) => getBybitReport(data));
