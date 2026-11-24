import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chronological, groupByCounterparty, otherAddress, relatedTransfers, transferTime, type FlowDirection, type FlowTransfer } from "@/lib/bybit-flow";
import { useModuleState } from "@/lib/module-state";
import { shortAddr } from "@/lib/types";

interface ViewProps {
  rows: FlowTransfer[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  viewKey: string;
}
interface AnchorProps extends ViewProps {
  anchor: FlowTransfer;
}

function TransferButton({ row, selectedId, onSelect }: Pick<ViewProps, "selectedId" | "onSelect"> & { row: FlowTransfer }) {
  return (
    <button type="button" aria-pressed={selectedId === row.id} onClick={() => onSelect(row.id)}
      className="font-mono text-primary underline-offset-4 hover:underline aria-pressed:font-semibold">
      {row.id}
    </button>
  );
}

function TransferList({ rows, selectedId, onSelect }: Pick<ViewProps, "rows" | "selectedId" | "onSelect">) {
  if (!rows.length) return <p className="py-2 text-sm text-muted-foreground">No transfers in this connection.</p>;
  return (
    <ul className="max-h-56 divide-y divide-border overflow-y-auto text-sm">
      {rows.map((row) => (
        <li key={row.id} className={"flex flex-wrap items-center justify-between gap-2 px-2 py-2 " + (selectedId === row.id ? "bg-muted" : "")}>
          <span className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span title={row.from}>{shortAddr(row.from)}</span><ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            <span title={row.to}>{shortAddr(row.to)}</span>
          </span>
          <span>{row.amount} {row.asset}</span>
          <TransferButton row={row} selectedId={selectedId} onSelect={onSelect} />
        </li>
      ))}
    </ul>
  );
}

function activateSvg(action: () => void) {
  return {
    role: "button",
    tabIndex: 0,
    className: "cursor-pointer",
    onClick: action,
    onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      action();
    },
  };
}

const NODE_WIDTH = 166;
const NODE_HEIGHT = 60;
const LANE_GAP = 76;
const X = { incoming: 12, sender: 260, recipient: 536, outgoing: 784 };
const colors = { incoming: "#4386c4", center: "#9265c2", outgoing: "#188776" };

type ExpandedWallet = { direction: FlowDirection; address: string };

function amountLabel(row: FlowTransfer) {
  return [row.amount, row.asset_symbol || row.asset.split(" [")[0]].filter(Boolean).join(" ");
}

export function DirectionalFlowGraph({ rows, anchor, selectedId, onSelect, viewKey }: AnchorProps) {
  const marker = useId();
  const [expanded, setExpanded] = useModuleState<ExpandedWallet | null>(viewKey + ":wallet", null);
  const [hover, setHover] = useState<string | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState<string | null>(null);
  const upstream = useMemo(() => groupByCounterparty(relatedTransfers(rows, anchor, "incoming"), "incoming"), [rows, anchor]);
  const downstream = useMemo(() => groupByCounterparty(relatedTransfers(rows, anchor, "outgoing"), "outgoing"), [rows, anchor]);
  const height = Math.max(188, Math.max(upstream.length, downstream.length) * LANE_GAP + 48);
  const middle = Math.min(210, (height + 32) / 2);
  const groups = expanded?.direction === "incoming" ? upstream : downstream;
  const focused = expanded ? groups.find((group) => group.address === expanded.address) : undefined;
  const farther = new Map<string, FlowTransfer>();
  if (focused && expanded) {
    for (const transfer of focused.transfers) {
      for (const other of relatedTransfers(rows, transfer, expanded.direction, [anchor.id])) farther.set(other.id, other);
    }
  }
  const preview = hover ?? keyboardFocus;
  function spotlight(key: string) {
    return {
      onMouseEnter: () => setHover(key), onMouseLeave: () => setHover(null),
      onFocus: () => setKeyboardFocus(key), onBlur: () => setKeyboardFocus(null),
    };
  }

  function node(address: string, x: number, y: number, label: string, action: () => void,
    active: boolean, color: string, caption: string, amount: string, pressed = active) {
    return (
      <g {...activateSvg(action)} aria-label={label} aria-pressed={pressed}>
        <title>{[address, caption, amount].filter(Boolean).join(" / ")}</title>
        <rect x={x} y={y - NODE_HEIGHT / 2} width={NODE_WIDTH} height={NODE_HEIGHT} rx={6}
          fill={active ? "var(--muted)" : "var(--card)"} stroke={color} strokeWidth={active ? 3 : 1.4} />
        <text x={x + 11} y={y - 11} fill="var(--muted-foreground)" fontSize={11}>{shortAddr(address)}</text>
        <text x={x + 11} y={y + 5} fill="var(--foreground)" fontSize={13} fontWeight={600}>{caption}</text>
        <text x={x + 11} y={y + 21} fill="var(--foreground)" fontSize={11}>{amount.length > 23 ? amount.slice(0, 21) + "..." : amount}</text>
      </g>
    );
  }

  function edge(fromX: number, fromY: number, toX: number, toY: number, label: string,
    role: keyof typeof colors, action: () => void, selected: boolean, emphasized: boolean) {
    const control = (fromX + toX) / 2;
    const d = "M" + fromX + "," + fromY + " C" + control + "," + fromY + " " + control + "," + toY + " " + toX + "," + toY;
    return (
      <g {...activateSvg(action)} aria-label={label} aria-pressed={selected}>
        <title>{label}</title>
        <path d={d} fill="none" stroke={colors[role]} strokeDasharray={role === "incoming" ? "6 4" : undefined}
          strokeWidth={emphasized ? 4 : role === "center" ? 3 : 2} markerEnd={"url(#" + marker + role + ")"} />
        <path d={d} fill="none" stroke="transparent" strokeWidth={16} pointerEvents="stroke" />
      </g>
    );
  }

  function branch(group: (typeof upstream)[number], index: number, direction: FlowDirection) {
    const incoming = direction === "incoming";
    const x = incoming ? X.incoming : X.outgoing;
    const y = 76 + index * LANE_GAP;
    const key = direction + ":" + group.address;
    const single = group.transfers.length === 1 ? group.transfers[0] : undefined;
    const caption = single?.id ?? group.transfers.length + " transfers";
    const amount = single ? amountLabel(single) : "Choose a transfer";
    const open = () => {
      setExpanded({ direction, address: group.address });
      if (single) onSelect(single.id);
    };
    const selected = group.transfers.some((transfer) => transfer.id === selectedId);
    const opened = focused?.address === group.address && expanded?.direction === direction;
    const emphasized = preview === key || selected || opened;
    const side = incoming ? "upstream" : "downstream";
    return (
      <g key={key} {...spotlight(key)} opacity={preview && preview !== key ? 0.4 : 1}>
        {edge(incoming ? x + NODE_WIDTH : X.recipient + NODE_WIDTH, incoming ? y : middle,
          incoming ? X.sender : x, incoming ? middle : y, "Inspect " + side + " connection " + group.address + ", " + caption + ", " + amount,
          direction, open, Boolean(opened || selected), Boolean(emphasized))}
        {node(group.address, x, y, "Expand " + side + " wallet " + group.address + ", " + caption, open,
          Boolean(emphasized), colors[direction], caption, amount, Boolean(opened || selected))}
      </g>
    );
  }

  function selectCenter() {
    setExpanded(null);
    onSelect(anchor.id);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Transfer directions">
        <span><span aria-hidden="true" className="mr-1 inline-block w-6 align-middle border-t-2 border-dashed" style={{ borderColor: colors.incoming }} />Incoming</span>
        <span><span aria-hidden="true" className="mr-1 inline-block w-6 align-middle border-t-4" style={{ borderColor: colors.center }} />Center transfer</span>
        <span><span aria-hidden="true" className="mr-1 inline-block w-6 align-middle border-t-2" style={{ borderColor: colors.outgoing }} />Outgoing</span>
      </div>
      <p className="text-sm text-muted-foreground">Follow the arrows from left to right. Hover or focus a branch to highlight it. Select a wallet or arrow to inspect its transfers.</p>
      <div role="region" aria-label="Directional flow graph" tabIndex={0} className="max-h-[32rem] overflow-auto rounded-md border border-border bg-background">
        <svg viewBox={"0 0 962 " + height} width="100%" height={height} className="min-w-[962px]">
          <defs>{(["incoming", "center", "outgoing"] as const).map((role) =>
            <marker key={role} id={marker + role} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0 0 L8 4 L0 8Z" fill={colors[role]} />
            </marker>)}</defs>
          <g fill="var(--muted-foreground)" fontSize={12} textAnchor="middle">
            <text x={X.incoming + NODE_WIDTH / 2} y={23}>Upstream senders</text>
            <text x={X.sender + NODE_WIDTH / 2} y={23}>Center sender</text>
            <text x={X.recipient + NODE_WIDTH / 2} y={23}>Center recipient</text>
            <text x={X.outgoing + NODE_WIDTH / 2} y={23}>Downstream recipients</text>
          </g>
          {upstream.map((item, index) => branch(item, index, "incoming"))}
          {downstream.map((item, index) => branch(item, index, "outgoing"))}
          <g {...spotlight("center")}>
            {edge(X.sender + NODE_WIDTH, middle, X.recipient, middle, "Select center transfer " + anchor.id, "center", selectCenter, selectedId === anchor.id, preview === "center" || selectedId === anchor.id)}
            {node(anchor.from, X.sender, middle, "Select center sender " + anchor.from, selectCenter, selectedId === anchor.id, colors.center, anchor.id, amountLabel(anchor))}
            {node(anchor.to, X.recipient, middle, "Select center recipient " + anchor.to, selectCenter, selectedId === anchor.id, colors.center, "Received from sender", amountLabel(anchor))}
          </g>
        </svg>
      </div>
      <p className="font-mono text-xs text-muted-foreground">Center transfer <TransferButton row={anchor} selectedId={selectedId} onSelect={onSelect} /> for {anchor.amount} {anchor.asset}</p>
      {!upstream.length && !downstream.length && <p className="text-sm text-muted-foreground">No earlier inputs to the sender or later outputs from the recipient appear in this evidence.</p>}
      {focused && expanded && (
        <section className="rounded-md border border-border p-3" aria-label="Expanded wallet">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="break-all font-mono text-xs">{focused.address}</p>
            <Button size="sm" variant="outline" onClick={() => setExpanded(null)}>Close wallet</Button>
          </div>
          <h4 className="mt-2 text-sm font-semibold">Transfers on this connection</h4>
          <TransferList rows={focused.transfers} selectedId={selectedId} onSelect={onSelect} />
          <h4 className="mt-3 text-sm font-semibold">{expanded.direction === "incoming" ? "Further upstream" : "Further downstream"}</h4>
          <TransferList rows={chronological([...farther.values()])} selectedId={selectedId} onSelect={onSelect} />
        </section>
      )}
    </div>
  );
}

export function TransferTimeline({ rows, selectedId, onSelect, viewKey }: ViewProps) {
  const [relation, setRelation] = useModuleState(viewKey + ":relation", "all");
  const [newest, setNewest] = useModuleState(viewKey + ":newest", false);
  const sorted = chronological(rows.filter((row) => relation === "all" || row.relations.includes(relation)));
  const visible = newest ? sorted.reverse() : sorted;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3 text-sm">
        <label className="flex items-center gap-2">Relation
          <select className="rounded border border-border bg-background p-1" value={relation} onChange={(event) => setRelation(event.target.value)}>
            <option value="all">All relations</option><option value="seed">Seed</option><option value="upstream">Upstream</option>
            <option value="downstream">Downstream</option><option value="parallel">Parallel</option>
          </select>
        </label>
        <Button size="sm" variant="outline" onClick={() => setNewest(!newest)}>{newest ? "Newest first" : "Oldest first"}</Button>
      </div>
      <div role="region" aria-label="Transfer timeline" tabIndex={0} className="max-h-96 overflow-auto rounded-md border border-border">
        <table className="w-full min-w-[41rem] text-left text-xs">
          <thead className="sticky top-0 bg-card text-muted-foreground">
            <tr>{["Time", "Transfer", "From", "To", "Amount", "Relation"].map((label) => <th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr>
          </thead>
          <tbody>
            {visible.map((row) => <tr key={row.id} className={"border-t border-border " + (selectedId === row.id ? "bg-muted" : "")}>
              <td className="whitespace-nowrap px-2 py-2">{transferTime(row.timestamp)}</td>
              <td className="px-2 py-2"><TransferButton row={row} selectedId={selectedId} onSelect={onSelect} /></td>
              <td className="px-2 py-2 font-mono" title={row.from}>{shortAddr(row.from)}</td>
              <td className="px-2 py-2 font-mono" title={row.to}>{shortAddr(row.to)}</td>
              <td className="whitespace-nowrap px-2 py-2">{row.amount} {row.asset}</td>
              <td className="px-2 py-2 capitalize">{row.relations.join(", ")}</td>
            </tr>)}
            {!visible.length && <tr><td colSpan={6} className="px-2 py-4 text-center text-muted-foreground">No transfers match this relation.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function TransferTree({ rows, anchor, selectedId, onSelect, viewKey }: AnchorProps) {
  const [expanded, setExpanded] = useModuleState<string[]>(viewKey + ":branches:" + anchor.id, []);
  const visited = [anchor.from.toLowerCase(), anchor.to.toLowerCase()];
  const toggle = (path: string) => setExpanded((previous) => previous.includes(path) ? previous.filter((item) => item !== path) : [...previous, path]);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Center transfer <TransferButton row={anchor} selectedId={selectedId} onSelect={onSelect} />. Expand a branch to follow its next transfer.</p>
      <div className="grid gap-3 lg:grid-cols-2">
        {(["incoming", "outgoing"] as const).map((direction) => (
          <section key={direction} className="max-h-96 overflow-auto rounded-md border border-border p-3">
            <h4 className="mb-2 text-sm font-semibold">{direction === "incoming" ? "Upstream branches" : "Downstream branches"}</h4>
            <TreeBranches rows={rows} anchor={anchor} direction={direction} path={[anchor.id]} visited={visited}
              expanded={expanded} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />
          </section>
        ))}
      </div>
    </div>
  );
}

function TreeBranches({ rows, anchor, direction, path, visited, expanded, toggle, selectedId, onSelect }: {
  rows: FlowTransfer[]; anchor: FlowTransfer; direction: FlowDirection; path: string[]; visited: string[];
  expanded: string[]; toggle: (path: string) => void; selectedId: string | null; onSelect: (id: string) => void;
}) {
  const next = relatedTransfers(rows, anchor, direction, path);
  if (!next.length) return <p className="py-1 text-xs text-muted-foreground">No further transfers in this direction.</p>;
  return (
    <ul className="space-y-1">
      {next.map((row) => {
        const address = otherAddress(row, direction);
        const repeated = visited.includes(address);
        const nextPath = [...path, row.id];
        const key = [direction, ...nextPath].join("/");
        const open = expanded.includes(key);
        return (
          <li key={row.id}>
            <div className={"flex flex-wrap items-center gap-2 rounded px-2 py-1.5 text-xs " + (selectedId === row.id ? "bg-muted" : "")}>
              {!repeated && (
                <button type="button" aria-expanded={open} aria-label={(open ? "Collapse " : "Expand ") + row.id}
                  className="rounded border border-border p-0.5" onClick={() => toggle(key)}>
                  {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
              )}
              <TransferButton row={row} selectedId={selectedId} onSelect={onSelect} />
              <span className="font-mono" title={address}>{direction === "incoming" ? "From " : "To "}{shortAddr(address)}</span>
              <span>{row.amount} {row.asset}</span>
              {repeated && <span className="text-muted-foreground">Address already on this path</span>}
            </div>
            {open && !repeated && <div className="ml-4 border-l border-border pl-2">
              <TreeBranches rows={rows} anchor={row} direction={direction} path={nextPath} visited={[...visited, address]}
                expanded={expanded} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />
            </div>}
          </li>
        );
      })}
    </ul>
  );
}
