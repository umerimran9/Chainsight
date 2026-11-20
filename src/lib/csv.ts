import type { Tx } from "./types";

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? "";
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); if (row.some((x) => x.trim())) rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  row.push(cur); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const pick = (h: string[], ...names: string[]) => h.findIndex((x) => names.includes(x.trim().toLowerCase()));

/** Accepts columns: hash, from, to, value (ETH), gasPrice (gwei), gasUsed, timeStamp, isError, input */
export function csvToTxs(text: string): Tx[] {
  const [head, ...body] = parseCsv(text);
  const cell = (r: string[], k: number) => (k >= 0 ? (r[k] ?? "") : "");
  if (!head) return [];
  const h = head.map((x) => x.toLowerCase());
  const i = {
    hash: pick(h, "hash", "txhash", "transaction hash"), from: pick(h, "from"), to: pick(h, "to"),
    value: pick(h, "value", "value_eth", "amount"), gas: pick(h, "gasprice", "gas_price"), used: pick(h, "gasused", "gas_used"),
    ts: pick(h, "timestamp", "time", "unixtimestamp"), err: pick(h, "iserror", "error", "status"), input: pick(h, "input", "data"),
  };
  if (i.from < 0 || i.to < 0) throw new Error("CSV needs at least 'from' and 'to' columns");
  return body.map((r, n) => {
    const num = (k: number) => Number(cell(r, k)) || 0;
    let ts = Number(cell(r, i.ts)) || 0;
    if (i.ts >= 0 && !ts) ts = Math.floor(Date.parse(cell(r, i.ts)) / 1000) || 0;
    const err = cell(r, i.err).trim().toLowerCase();
    return {
      hash: cell(r, i.hash).trim() || `row-${n + 1}`,
      from: cell(r, i.from).trim().toLowerCase(), to: cell(r, i.to).trim().toLowerCase(),
      value: num(i.value), gasPrice: num(i.gas), gasUsed: num(i.used), timeStamp: ts,
      isError: err === "1" || err === "true" || err === "failed", input: cell(r, i.input) || "0x",
    };
  });
}

export const SAMPLE_CSV = `hash,from,to,value,gasPrice,gasUsed,timeStamp,isError,input
0xa1,0x1111111111111111111111111111111111111111,0x2222222222222222222222222222222222222222,0.42,24,21000,1731500000,0,0x
0xa2,0x1111111111111111111111111111111111111111,0x910cbd523d972eb0a6f4cae4618ad62622b39dbf,10,31,52000,1731500030,0,0xb214faa5
0xa3,0x3333333333333333333333333333333333333333,0x4444444444444444444444444444444444444444,150,180,21000,1731500040,0,0x
0xa4,0x5555555555555555555555555555555555555555,0x6666666666666666666666666666666666666666,0,22,46000,1731500300,1,0x095ea7b3ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff
0xa5,0x1111111111111111111111111111111111111111,0x7777777777777777777777777777777777777777,5,25,21000,1731500050,0,0x
`;

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const keys = Object.keys(rows[0] ?? {});
  const esc = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [keys.join(","), ...rows.map((r) => keys.map((k) => esc(r[k])).join(","))].join("\n");
}
