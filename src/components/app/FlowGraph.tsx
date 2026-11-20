import { useMemo, useState } from "react";
import { shortAddr, type FlowEdge, type FlowNode } from "@/lib/types";

export function FlowGraph({ nodes, edges, symbol, root, selected, onSelect }: { nodes: FlowNode[]; edges: FlowEdge[]; symbol: string; root: string; selected: string | null; onSelect: (id: string) => void }) {
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const layout = useMemo(() => {
    const depths = [...new Set(nodes.map((n) => n.depth))].sort((a, b) => a - b);
    const colW = 220, rowH = 64, padX = 90, padY = 40;
    const cols = depths.map((d) => nodes.filter((n) => n.depth === d).sort((a, b) => b.inValue + b.outValue - (a.inValue + a.outValue)));
    const maxRows = Math.max(1, ...cols.map((c) => c.length));
    const H = maxRows * rowH + padY * 2;
    const pos = new Map<string, { x: number; y: number }>();
    cols.forEach((c, ci) => { const off = (H - c.length * rowH) / 2; c.forEach((n, ri) => pos.set(n.id, { x: padX + ci * colW, y: off + ri * rowH + rowH / 2 })); });
    return { pos, W: padX * 2 + (depths.length - 1) * colW, H, depths };
  }, [nodes]);
  const maxV = Math.max(...edges.map((e) => e.value)) || 1;
  const link = (id: string) => edges.some((e) => (e.from === selected && e.to === id) || (e.to === selected && e.from === id));

  return (
    <div className="overflow-auto rounded border border-border bg-background">
      <svg width={Math.max(layout.W, 600)} height={layout.H} className="block">
        <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="var(--muted-foreground)" /></marker></defs>
        {layout.depths.map((d) => { const x = layout.pos.get(nodes.find((n) => n.depth === d)!.id)!.x; return <text key={d} x={x} y={18} textAnchor="middle" fontSize="10" fill="var(--muted-foreground)">{d < 0 ? "Sources" : d === 0 ? "Origin" : `Hop ${d}`}</text>; })}
        {edges.map((e) => {
          const a = layout.pos.get(e.from), b = layout.pos.get(e.to); if (!a || !b) return null;
          const back = b.x <= a.x; const mx = (a.x + b.x) / 2;
          const d = back ? `M${a.x},${a.y} C${a.x + 80},${a.y - 60} ${b.x - 80},${b.y - 60} ${b.x - 14},${b.y}` : `M${a.x + 14},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x - 16},${b.y}`;
          const active = hoverEdge === e.id || selected === e.from || selected === e.to;
          return (
            <g key={e.id} onMouseEnter={() => setHoverEdge(e.id)} onMouseLeave={() => setHoverEdge(null)}>
              <path d={d} fill="none" stroke={active ? "var(--primary)" : "var(--ring)"} strokeOpacity={active ? 0.9 : 0.45} strokeWidth={1 + Math.sqrt(e.value / maxV) * 6} markerEnd="url(#arr)" />
              {active && <text x={mx} y={(a.y + b.y) / 2 - 6} textAnchor="middle" fontSize="10" fill="var(--foreground)" className="font-mono">{e.amount} {symbol}</text>}
            </g>
          );
        })}
        {nodes.map((n) => {
          const p = layout.pos.get(n.id)!; const isRoot = n.id === root; const flag = n.tags.length > 0;
          const dim = selected && selected !== n.id && !link(n.id);
          return (
            <g key={n.id} transform={`translate(${p.x},${p.y})`} onClick={() => onSelect(n.id)} className="cursor-pointer" opacity={dim ? 0.35 : 1}>
              <circle r={isRoot ? 14 : 11} fill={flag ? "var(--risk-high)" : isRoot ? "var(--primary)" : "var(--card)"} stroke={selected === n.id ? "var(--foreground)" : flag ? "var(--risk-high)" : "var(--primary)"} strokeWidth={selected === n.id ? 2.5 : 1.5} />
              <text y={isRoot ? 30 : 26} textAnchor="middle" fontSize="10" fill="var(--foreground)" className="font-mono">{shortAddr(n.id)}</text>
              {flag && <text y={-18} textAnchor="middle" fontSize="9" fill="var(--risk-high)">{n.tags[0]}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
