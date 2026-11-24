import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { executionLabel, LiveScoreBadge, LiveTransactionInspector } from "@/components/app/LiveTransactionInspector";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pollLiveTransactions } from "@/lib/analysis.functions";
import { watchAddress, watchSnapshot, type LiveWatchRow, type WatchSnapshot } from "@/lib/live-watch";
import { shortAddr } from "@/lib/types";
import { useModuleState } from "@/lib/module-state";

const STORAGE_KEY = "chainsight.ethereum-watch.v1";
const POLL_MS = 5000;
const RETRY_MS = 15000;
const networkWatch: WatchSnapshot = { address: null, cursor: null, running: true, rows: [] };
const ethFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });

export function LiveTransactionFeed() {
  const poll = useServerFn(pollLiveTransactions);
  const [draft, setDraft] = useModuleState<string | null>("transactions.live.draft", null);
  const [watch, setWatch] = useState<WatchSnapshot | null>(null);
  const currentWatch = useRef<WatchSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [checking, setChecking] = useState(false);
  const [selected, setSelected] = useModuleState<LiveWatchRow | null>("transactions.live.selection", null);
  const address = watch?.address;
  const addressInput = draft ?? address ?? "";
  const running = watch?.running === true;

  const save = useCallback((next: WatchSnapshot) => {
    currentWatch.current = next;
    setWatch(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      setStorageWarning(true);
    }
  }, []);

  useEffect(() => {
    let initial = networkWatch;
    try {
      const cached = localStorage.getItem(STORAGE_KEY);
      if (cached) {
        const restored = watchSnapshot.safeParse(JSON.parse(cached));
        if (restored.success) initial = restored.data;
      }
    } catch {
      setStorageWarning(true);
    }
    currentWatch.current = initial;
    setWatch(initial);
  }, []);

  useEffect(() => {
    if (!running || address === undefined) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function step() {
      const previous = currentWatch.current;
      if (!active || !previous?.running || previous.address !== address) return;
      setChecking(true);
      let delay = POLL_MS;
      try {
        const res = await poll({ data: { address: previous.address, cursor: previous.cursor } });
        if (!active || currentWatch.current !== previous) return;
        if (res.error) {
          setError(res.error);
          delay = RETRY_MS;
        } else {
          setError(null);
          const row = res.row;
          const rows = row ? [row, ...previous.rows.filter((item) => item.hash !== row.hash)].slice(0, 25) : previous.rows;
          save({ ...previous, cursor: res.cursor, rows });
        }
      } catch {
        if (!active || currentWatch.current !== previous) return;
        setError("Could not reach the live feed. Retrying.");
        delay = RETRY_MS;
      } finally {
        if (active && currentWatch.current?.running && currentWatch.current.address === address) {
          setChecking(false);
          timer = setTimeout(() => void step(), delay);
        }
      }
    }

    void step();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address, running, poll, save]);

  function start(target: string | null) {
    const existing = currentWatch.current;
    setError(null);
    setSelected(null);
    setDraft(target ?? "");
    if (existing?.address === target && existing.running) return;
    save(existing?.address === target
      ? { ...existing, running: true }
      : { address: target, cursor: null, running: true, rows: [] });
  }

  function pause() {
    if (!currentWatch.current) return;
    save({ ...currentWatch.current, running: false });
    setChecking(false);
    setError(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{address ? "Address watch" : "Ethereum mainnet"}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {address ? "Top-level transactions with six confirmations." : "One transaction per block, with two confirmations."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {address && <Button size="sm" variant="outline" onClick={() => start(null)}>Mainnet feed</Button>}
          {watch && (running
            ? <Button size="sm" variant="outline" onClick={pause}>Pause feed</Button>
            : <Button size="sm" onClick={() => start(watch.address)}>Resume feed</Button>)}
        </div>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        const parsed = watchAddress.safeParse(addressInput);
        if (parsed.success) start(parsed.data);
        else setError("Enter a valid Ethereum address.");
      }}>
        <div className="min-w-0 flex-1 basis-64">
          <Label htmlFor="watch-address">Watch a wallet or contract</Label>
          <Input id="watch-address" className="mt-1.5 font-mono" placeholder="0x?" value={addressInput}
            onChange={(event) => setDraft(event.target.value)} />
        </div>
        <Button type="submit" variant="outline" disabled={!addressInput.trim()}>Watch address</Button>
      </form>
      <p role="status" className="text-sm text-muted-foreground">
        {!watch ? "Connecting to Ethereum?" : !running ? "Feed paused" : error ? "Waiting to retry?" : checking ? "Checking for new transactions?" : "Monitoring confirmed transactions"}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {storageWarning && <p className="text-sm text-muted-foreground">This browser could not save the feed cursor.</p>}
      <div className="max-h-[32rem] overflow-auto rounded-md border border-border">
        <table aria-label="Live Ethereum transactions" className="w-full min-w-[42rem] text-left text-sm">
          <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="px-3 py-2.5 font-medium">Transaction</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Mined</th>
              <th scope="col" className="px-3 py-2.5 font-medium">From ? To</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">ETH</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Execution</th>
              <th scope="col" className="px-3 py-2.5 font-medium">RF assessment</th>
            </tr>
          </thead>
          <tbody>
            {watch?.rows.map((row) => {
              const { hash, position, timestamp, assessment } = row;
              const { evidence } = assessment;
              return (
                <tr key={hash} onClick={() => setSelected(row)} className="cursor-pointer border-b border-border/60 last:border-0 hover:bg-muted">
                  <td className="px-3 py-2.5">
                    <button type="button" className="font-mono text-primary underline-offset-4 hover:underline"
                      aria-label={"Inspect transaction " + hash} onClick={(event) => { event.stopPropagation(); setSelected(row); }}>
                      {shortAddr(hash)}
                    </button>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono">
                    <span>#{position.blockNumber}</span>
                    {timestamp !== undefined && <span className="block text-xs text-muted-foreground">{new Date(timestamp * 1000).toLocaleTimeString()}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted-foreground">
                    {shortAddr(evidence.from)} ? {evidence.to ? shortAddr(evidence.to) : "Contract creation"}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">{ethFormat.format(Number(evidence.features.value) / 1e18)}</td>
                  <td className="px-3 py-2.5">{executionLabel(row)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5"><LiveScoreBadge row={row} /></td>
                </tr>
              );
            })}
            {!watch?.rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">Waiting for the first transaction</td></tr>}
          </tbody>
        </table>
      </div>
      <LiveTransactionInspector row={selected} onClose={() => setSelected(null)} onWatchAddress={start} />
    </div>
  );
}
