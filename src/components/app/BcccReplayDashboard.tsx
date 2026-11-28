import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { z } from "zod";
import { Panel, RiskBadge, Stat } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { nextBcccReplay } from "@/lib/analysis.functions";
import { bcccReplayRow, type BcccReplayRow } from "@/lib/bccc";
import { useModuleState } from "@/lib/module-state";
import { shortAddr } from "@/lib/types";

const STORAGE_KEY = "chainsight.bccc-replay.v1";
const WINDOW = 100;
const snapshotSchema = z.object({
  cursor: z.number().int().nonnegative(),
  total: z.number().int().positive().nullable(),
  alerts: z.number().int().nonnegative(),
  running: z.boolean(),
  rows: z.array(bcccReplayRow).max(WINDOW),
});
type Snapshot = z.infer<typeof snapshotSchema>;
type Filter = "all" | "alert" | "below";
const initial: Snapshot = { cursor: 0, total: null, alerts: 0, running: true, rows: [] };

const tooltip = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 } };

export function BcccReplayDashboard() {
  const next = useServerFn(nextBcccReplay);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const current = useRef<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speed, setSpeed] = useModuleState("transactions.replay.speed", 1);
  const [filter, setFilter] = useModuleState<Filter>("transactions.replay.filter", "all");
  const running = snapshot?.running === true;
  const complete = snapshot?.total != null && snapshot.cursor === snapshot.total;

  function save(data: Snapshot) {
    current.current = data;
    setSnapshot(data);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // The replay can continue in memory when storage is unavailable.
    }
  }

  useEffect(() => {
    let restored = initial;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const parsed = saved ? snapshotSchema.safeParse(JSON.parse(saved)) : null;
      if (parsed?.success) restored = parsed.data;
    } catch {
      // A clean replay can still start without local storage.
    }
    current.current = restored;
    setSnapshot(restored);
  }, []);

  useEffect(() => {
    if (!running) return;
    let active = true;
    let timeout: ReturnType<typeof setTimeout>;

    async function advance() {
      const previous = current.current;
      if (!active || !previous?.running) return;
      let delay = 4000 / speed;
      try {
        const response = await next({ data: { cursor: previous.cursor } });
        if (!active || current.current !== previous) return;
        if (!response.result) {
          setError(response.error ?? "Could not fetch the next BCCC result.");
          delay = 8000;
        } else {
          setError(null);
          const { row, total, nextCursor } = response.result;
          save({
            cursor: nextCursor,
            total,
            alerts: previous.alerts + (row?.alert ? 1 : 0),
            running: nextCursor < total,
            rows: row ? [row, ...previous.rows].slice(0, WINDOW) : previous.rows,
          });
        }
      } catch {
        if (!active || current.current !== previous) return;
        setError("Could not reach the BCCC replay service. Retrying.");
        delay = 8000;
      } finally {
        if (active && current.current?.running) timeout = setTimeout(() => void advance(), delay);
      }
    }

    timeout = setTimeout(() => void advance(), current.current?.cursor === 0 ? 0 : 4000 / speed);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [running, speed, next]);

  function toggleRunning() {
    const previous = current.current;
    if (previous && !complete) {
      setError(null);
      save({ ...previous, running: !previous.running });
    }
  }

  function restart() {
    setError(null);
    setFilter("all");
    save({ ...initial, running: false });
  }

  const rows = snapshot?.rows ?? [];
  const visible = filter === "all" ? rows : rows.filter((row) => row.alert === (filter === "alert"));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">Historical Ethereum activity</h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">Transactions appear in block order. Select an alert to inspect the activity that contributed to its risk score.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="replay-speed" className="text-xs">Playback speed</Label>
            <select id="replay-speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}
              className="ml-2 h-8 rounded-md border border-border bg-background px-2 text-sm">
              <option value={1}>1?</option><option value={2}>2?</option><option value={4}>4?</option>
            </select>
          </div>
          <Button size="sm" variant="outline" onClick={restart} disabled={!snapshot?.cursor}>Reset replay</Button>
          <Button size="sm" onClick={toggleRunning} disabled={!snapshot || complete}>{running ? "Pause replay" : "Resume replay"}</Button>
        </div>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {error ? "Replay waiting to retry" : complete ? "Replay complete" : running ? "Replaying transactions" : snapshot ? "Replay paused" : "Loading replay"}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Transactions scored" value={(snapshot?.cursor ?? 0).toLocaleString()} hint={snapshot?.total ? "of " + snapshot.total.toLocaleString() : "BCCC transaction archive"} />
        <Stat label="Alerts" value={(snapshot?.alerts ?? 0).toLocaleString()} />
        <Stat label="Below threshold" value={((snapshot?.cursor ?? 0) - (snapshot?.alerts ?? 0)).toLocaleString()} />
        <Stat label="Alert threshold" value={rows[0]?.threshold.toFixed(6) ?? "?"} />
      </div>
      {snapshot && <ReplayCharts rows={rows} alerts={snapshot.alerts} count={snapshot.cursor} />}
      <Panel title="Transactions" action={
        <div>
          <Label htmlFor="replay-filter" className="sr-only">Filter transactions</Label>
          <select id="replay-filter" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}
            className="h-8 rounded-md border border-border bg-background px-2 text-sm">
            <option value="all">All decisions</option><option value="alert">Alerts only</option><option value="below">Below threshold</option>
          </select>
        </div>
      }>
        <div className="max-h-[32rem] overflow-auto">
          <table aria-label="BCCC replay transactions" className="w-full min-w-[32rem] text-left text-sm">
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-2 py-2 font-medium">Sequence</th>
                <th scope="col" className="px-2 py-2 font-medium">Transaction hash</th>
                <th scope="col" className="px-2 py-2 font-medium">Block</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Risk score</th>
                <th scope="col" className="px-2 py-2 font-medium">Decision</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => <ReplayTableRow row={row} key={row.hash} />)}
              {!visible.length && <tr><td colSpan={5} className="py-5 text-center text-muted-foreground">
                {rows.length ? "No recent transactions match this filter." : "Waiting for the first transaction."}
              </td></tr>}
            </tbody>
          </table>
          {rows.length === WINDOW && <p className="mt-2 text-xs text-muted-foreground">Latest {WINDOW} replayed transactions</p>}
        </div>
      </Panel>
    </div>
  );
}

function ReplayTableRow({ row }: { row: BcccReplayRow }) {
  const to = "/transactions/$hash";
  return (
    <tr className="group relative border-b border-border/60 last:border-0 hover:bg-muted">
      <td className="px-2 py-2.5 font-mono">{row.sequence}</td>
      <td className="px-2 py-2.5 font-mono">
        <Link to={to} params={{ hash: row.hash }} aria-label={"Inspect BCCC transaction " + row.hash}
          className="text-primary underline-offset-4 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring group-hover:underline">
          {shortAddr(row.hash)}
        </Link>
      </td>
      <td className="px-2 py-2.5 font-mono">{row.blockNumber}</td>
      <td className="px-2 py-2.5 text-right font-mono">{row.score.toFixed(6)}</td>
      <td className="whitespace-nowrap px-2 py-2.5">
        <RiskBadge level={row.alert ? "high" : "low"}>{row.alert ? "Alert" : "Below threshold"}</RiskBadge>
      </td>
    </tr>
  );
}

export function ReplayCharts({ rows, alerts, count }: { rows: Pick<BcccReplayRow, "score" | "sequence" | "threshold">[]; alerts: number; count: number }) {
  if (!rows.length) return null;
  const trend = rows.slice(0, 40).reverse();
  const decisions = [{ decision: "Alerts", count: alerts }, { decision: "Below threshold", count: count - alerts }];
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="Recent transaction risk scores" className="lg:col-span-2">
        <ResponsiveContainer width="100%" height={190}>
          <LineChart data={trend} margin={{ left: 0, right: 12, top: 12 }}>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis dataKey="sequence" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <YAxis domain={[0, 1]} width={34} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <Tooltip {...tooltip} labelFormatter={(step) => "Transaction " + step} />
            <ReferenceLine y={rows[0]?.threshold ?? 0} stroke="var(--risk-high)" strokeDasharray="4 4" />
            <Line type="linear" name="Risk score" dataKey="score" stroke="var(--chart-1)" strokeWidth={2} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </Panel>
      <Panel title="Security review outcomes">
        <ResponsiveContainer width="100%" height={190}>
          <BarChart data={decisions} margin={{ left: 0, right: 8, top: 12 }}>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis dataKey="decision" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <YAxis allowDecimals={false} width={28} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
            <Tooltip {...tooltip} />
            <Bar dataKey="count" name="Transactions" radius={[4, 4, 0, 0]} isAnimationActive={false}>
              <Cell fill="var(--risk-high)" /><Cell fill="var(--chart-2)" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  );
}
