import { ResponsiveContainer, Sankey } from "recharts";
import type { BybitSankeyFlow } from "@/lib/bybit";

type NodeProps = {
  x: number; y: number; width: number; height: number;
  payload: BybitSankeyFlow["nodes"][number];
};

type LinkProps = {
  sourceX: number; sourceY: number; targetX: number; targetY: number;
  sourceControlX: number; targetControlX: number; linkWidth: number;
  payload: BybitSankeyFlow["links"][number];
};

function addressNode({ x, y, width, height, payload }: NodeProps) {
  return <g>
    <title>{payload.name}</title>
    <rect x={x} y={y} width={width} height={height} rx={2} fill={payload.color} />
    {height >= 12 && <text
      x={x + width + 5} y={y + height / 2} dominantBaseline="middle" fontSize={10}
      fill="var(--foreground)" stroke="var(--background)" strokeWidth={2} paintOrder="stroke"
      pointerEvents="none"
    >{payload.label}</text>}
  </g>;
}

function transferBand({ sourceX, sourceY, targetX, targetY, sourceControlX, targetControlX, linkWidth, payload }: LinkProps) {
  return <path
    d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
    fill="none" stroke={payload.color} strokeWidth={linkWidth}
  ><title>{payload.id} · {payload.amount}</title></path>;
}

export function BybitSankey({ flow }: { flow: BybitSankeyFlow }) {
  const height = Math.max(350, Math.min(1500, flow.nodes.length * 10));
  return <div role="img" aria-label={`Sankey diagram for ${flow.asset}`} className="overflow-x-auto rounded border border-border bg-background">
    <div className="min-w-[660px]">
      <ResponsiveContainer width="100%" height={height}>
        <Sankey data={flow} node={addressNode} link={transferBand} nodeWidth={14}
          nodePadding={6} margin={{ top: 20, right: 110, bottom: 20, left: 20 }}
        />
      </ResponsiveContainer>
    </div>
  </div>;
}
