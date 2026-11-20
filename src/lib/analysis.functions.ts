import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { traceAml } from "./aml.server";
import { getAddressTxs } from "./etherscan.server";
import { scanContract, scoreTxs } from "./models.server";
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

export const traceFunds = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ query: z.string().trim().max(66) }).parse(d))
  .handler(async ({ data }) => {
    try {
      return { error: null, trace: await traceAml(data.query.toLowerCase()) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Unable to trace funds.", trace: null };
    }
  });
