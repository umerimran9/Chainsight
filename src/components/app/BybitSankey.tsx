import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { Sankey } from "recharts";
import { Button } from "@/components/ui/button";
import type { BybitEvidence, BybitSankeyFlow } from "@/lib/bybit";
import { relatedTransfers } from "@/lib/bybit-flow";
import { shortAddr } from "@/lib/types";

type Mark = { kind: "node" | "transfer"; index: number };
type EvidenceRow = BybitEvidence["rows"][number];

type NodeProps = {
  x: number; y: number; width: number; height: number; index: number;
  payload: BybitSankeyFlow["nodes"][number];
};

type LinkProps = {
  sourceX: number; sourceY: number; targetX: number; targetY: number;
  sourceControlX: number; targetControlX: number; linkWidth: number; index: number;
  payload: Pick<BybitSankeyFlow["links"][number], "id" | "amount" | "color">;
};

const margin = { top: 20, right: 110, bottom: 20, left: 20 };

function sameMark(left: Mark | null, right: Mark) {
  return left?.kind === right.kind && left.index === right.index;
}

const ZOOM_LEVELS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const FIT_LEVEL = 1;

function SankeyViewport({ asset, height, children }: { asset: string; height: number; children: (width: number) => ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [level, setLevel] = useState(FIT_LEVEL);
  const [panning, setPanning] = useState(false);
  const centered = useRef(false);
  const pendingCenter = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const scale = ZOOM_LEVELS[level]!;
  const chartWidth = Math.max(600, width);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !width) return;
    if (pendingCenter.current) {
      const { x, y } = pendingCenter.current;
      element.scrollTo(x * scale - element.clientWidth / 2, y * scale - element.clientHeight / 2);
      pendingCenter.current = null;
    } else if (!centered.current) {
      centered.current = true;
      const seed = element.querySelector("[data-seed-band]")?.getBoundingClientRect();
      if (seed) {
        const bounds = element.getBoundingClientRect();
        element.scrollTo(
          element.scrollLeft + seed.left + seed.width / 2 - bounds.left - element.clientWidth / 2,
          element.scrollTop + seed.top + seed.height / 2 - bounds.top - element.clientHeight / 2,
        );
      }
    }
  }, [scale, width]);

  function zoomTo(next: number) {
    const element = viewport.current;
    if (!element || next === level || next < 0 || next >= ZOOM_LEVELS.length) return;
    pendingCenter.current = {
      x: (element.scrollLeft + element.clientWidth / 2) / scale,
      y: (element.scrollTop + element.clientHeight / 2) / scale,
    };
    setLevel(next);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (event.button !== 0 || event.pointerType === "touch") return;
    const element = event.currentTarget;
    if (element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop, moved: false };
  }

  function pan(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    const element = event.currentTarget;
    if (!current.moved && Math.hypot(dx, dy) < 5) return;
    if (!current.moved) {
      current.moved = true;
      suppressClick.current = true;
      element.setPointerCapture(event.pointerId);
      setPanning(true);
    }
    element.scrollLeft = current.left - dx;
    element.scrollTop = current.top - dy;
  }

  function stopDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
  }

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" aria-label="Zoom out" disabled={level === 0} onClick={() => zoomTo(level - 1)}><Minus /></Button>
        <span className="min-w-12 text-center text-xs tabular-nums" role="status" aria-label="Sankey zoom">{scale * 100}%</span>
        <Button size="sm" variant="outline" aria-label="Zoom in" disabled={level === ZOOM_LEVELS.length - 1} onClick={() => zoomTo(level + 1)}><Plus /></Button>
        <p className="text-xs text-muted-foreground">Drag to pan. Select a band or address to inspect it.</p>
      </div>
      <div ref={viewport} role="region" aria-label={"Interactive Sankey diagram for " + asset} tabIndex={0}
        className={"max-h-[min(65vh,34rem)] select-none overflow-auto rounded border border-border bg-background [scrollbar-gutter:stable] " + (panning ? "cursor-grabbing" : "cursor-grab")}
        onPointerDown={startDrag} onPointerMove={pan} onPointerUp={stopDrag} onPointerCancel={stopDrag}
        onLostPointerCapture={stopDrag} onPointerLeave={(event) => { if (!drag.current?.moved) stopDrag(event); }}
        onClickCapture={(event) => {
          if (suppressClick.current && event.detail > 0) {
            event.stopPropagation();
            suppressClick.current = false;
          }
        }}>
        <div className="relative overflow-hidden" style={{ width: Math.ceil(chartWidth * scale), height: Math.ceil(height * scale) }}>
          {width > 0 && <div className={"absolute left-0 top-0 origin-top-left " + (panning ? "pointer-events-none" : "")}
            style={{ transform: "scale(" + scale + ")" }}>
            {children(chartWidth)}
          </div>}
        </div>
      </div>
    </>
  );
}

export function BybitSankey({ flow, rows, seedId, selectedId, onSelectTransfer }: {
  flow: BybitSankeyFlow;
  rows: EvidenceRow[];
  seedId: string | undefined;
  selectedId: string | null;
  onSelectTransfer: (id: string | null) => void;
}) {
  const [selection, setSelection] = useState<Mark | null>(null);
  const [hovered, setHovered] = useState<Mark | null>(null);
  const seed = flow.links.find((link) => link.id === seedId);
  const matchedTransfer = selectedId ? flow.links.findIndex((link) => link.id === selectedId) : -1;
  const linkedSelection: Mark | null = matchedTransfer >= 0 ? { kind: "transfer", index: matchedTransfer } : null;
  const pinned = selection?.kind === "node" ? selection : linkedSelection;
  const active = hovered ?? pinned;

  function clearSelection() {
    setSelection(null);
    setHovered(null);
    onSelectTransfer(null);
  }

  const evidence = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const connections = useMemo(() => {
    if (!active) return null;
    const nodes = new Set<number>();
    const links = new Set<number>();
    const transfer = active.kind === "transfer" ? evidence.get(flow.links[active.index]?.id ?? "") : undefined;
    const neighbors = transfer ? new Set([
      ...relatedTransfers(rows, transfer, "incoming"), ...relatedTransfers(rows, transfer, "outgoing"),
    ].map((row) => row.id)) : undefined;
    if (active.kind === "node") nodes.add(active.index);
    flow.links.forEach((link, index) => {
      const matches = active.kind === "transfer" ? index === active.index || neighbors?.has(link.id)
        : link.source === active.index || link.target === active.index;
      if (matches) {
        links.add(index);
        nodes.add(link.source);
        nodes.add(link.target);
      }
    });
    return { nodes, links };
  }, [active, evidence, flow, rows]);

  function interaction(mark: Mark, label: string) {
    const select = () => {
      if (mark.kind === "transfer") {
        const transfer = flow.links[mark.index];
        if (transfer) onSelectTransfer(sameMark(pinned, mark) ? null : transfer.id);
        setSelection(null);
      } else {
        setSelection((previous) => sameMark(previous, mark) ? null : mark);
      }
    };
    const clear = () => setHovered((previous) => sameMark(previous, mark) ? null : previous);
    return {
      role: "button",
      tabIndex: 0,
      "aria-label": label,
      "aria-pressed": sameMark(pinned, mark),
      "aria-controls": "bybit-flow-inspector",
      className: "cursor-pointer",
      onMouseEnter: () => setHovered(mark),
      onMouseLeave: clear,
      onFocus: () => setHovered(mark),
      onBlur: clear,
      onClick: select,
      onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select();
        } else if (event.key === "Escape") {
          clearSelection();
        }
      },
    };
  }

  function addressNode({ x, y, width, height, index, payload }: NodeProps) {
    const mark: Mark = { kind: "node", index };
    const highlighted = sameMark(active, mark);
    const isSeedAddress = seed?.source === index || seed?.target === index;
    return (
      <g {...interaction(mark, "Inspect address node " + payload.name)}
        opacity={connections && !connections.nodes.has(index) ? 0.22 : 1}>
        <title>{payload.name}</title>
        <rect x={x} y={y} width={width} height={height} rx={2} fill={payload.color}
          stroke={highlighted ? "var(--foreground)" : "none"} strokeWidth={highlighted ? 1.4 : 0} />
        {(height >= 17 || highlighted || isSeedAddress) && <text
          x={x + width + 5} y={y + height / 2} dominantBaseline="middle" fontSize={12}
          fill="var(--foreground)" stroke="var(--background)" strokeWidth={2} paintOrder="stroke" pointerEvents="none"
        >{payload.label}</text>}
      </g>
    );
  }

  function transferBand({ sourceX, sourceY, targetX, targetY, sourceControlX, targetControlX, linkWidth, index, payload }: LinkProps) {
    const mark: Mark = { kind: "transfer", index };
    const path = "M" + sourceX + "," + sourceY + " C" + sourceControlX + "," + sourceY + " "
      + targetControlX + "," + targetY + " " + targetX + "," + targetY;
    return (
      <g {...interaction(mark, "Inspect transfer " + payload.id)}>
        <title>{payload.id}, {payload.amount} {flow.asset}</title>
        <path data-seed-band={payload.id === seedId ? true : undefined} d={path} fill="none" stroke={payload.color} strokeWidth={payload.id === seedId ? Math.max(2, linkWidth) : linkWidth}
          strokeOpacity={connections && !connections.links.has(index) ? 0.16 : 1} pointerEvents="none" />
        <path d={path} fill="none" stroke="transparent" strokeWidth={Math.max(4, linkWidth)} pointerEvents="stroke" />
      </g>
    );
  }

  const height = Math.max(340, flow.links.length * 23);
  return (
    <>
      <SankeyViewport asset={flow.asset} height={height}>
        {(width) => <Sankey width={width} height={height} data={flow} node={addressNode} link={transferBand}
          nodeWidth={16} nodePadding={10} margin={margin} />}
      </SankeyViewport>
      <div id="bybit-flow-inspector">
        {pinned?.kind === "node" && <AddressConnections index={pinned.index} flow={flow} evidence={evidence} />}
      </div>
      {pinned && <Button className="mt-2" size="sm" variant="outline" onClick={clearSelection}>Clear selection</Button>}
    </>
  );
}

function AddressConnections({ index, flow, evidence }: {
  index: number;
  flow: BybitSankeyFlow;
  evidence: Map<string, EvidenceRow>;
}) {
  const node = flow.nodes[index];
  if (!node) return null;
  const links = flow.links.filter((link) => link.source === index || link.target === index);
  return (
    <section className="mt-3 rounded-md border border-border bg-card p-3 text-sm" aria-label="Selected address connections">
      <h4 className="font-semibold">Connected transfers</h4>
      <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{node.name}</p>
      <ul className="mt-2 max-h-56 divide-y divide-border overflow-y-auto">
        {links.map((link) => {
          const row = evidence.get(link.id);
          if (!row) return null;
          const outgoing = link.source === index;
          return (
            <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{outgoing ? "To " + shortAddr(row.to) : "From " + shortAddr(row.from)}, {row.amount} {row.asset}</span>
              <a href={"#" + row.id} className="font-mono text-primary underline">{row.id}</a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
