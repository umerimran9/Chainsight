import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { RiskLevel, ScoreSource } from "@/lib/types";

export function PageHeader({ eyebrow, title, description, right }: { eyebrow: string; title: string; description: string; right?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
      <div className="max-w-2xl">
        <div className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{eyebrow}</div>
        <h1 className="mt-2 text-3xl text-foreground">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      </div>
      {right}
    </div>
  );
}

export function Panel({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border border-border bg-card p-5 shadow-soft", className)}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-2">
          {title && <h3 className="text-sm font-semibold text-card-foreground">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4 shadow-soft">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-2xl text-card-foreground">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

const levelCls: Record<string, string> = {
  low: "bg-risk-low/12 text-risk-low border-risk-low/30",
  none: "bg-muted text-muted-foreground border-border",
  medium: "bg-risk-medium/15 text-risk-medium border-risk-medium/35",
  high: "bg-risk-high/12 text-risk-high border-risk-high/30",
  critical: "bg-risk-high/20 text-risk-high border-risk-high/50",
};
export function RiskBadge({ level, children }: { level: RiskLevel | "none" | "critical"; children?: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium capitalize", levelCls[level])}>
      {children ?? level}
    </span>
  );
}

export const riskColor = (l: string) =>
  l === "high" || l === "critical" ? "var(--risk-high)" : l === "medium" ? "var(--risk-medium)" : l === "low" ? "var(--risk-low)" : "var(--muted-foreground)";

export function ScoreDial({ score, level, label = "Risk score" }: { score: number; level: RiskLevel; label?: string }) {
  const r = 44, c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="h-24 w-24 -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--muted)" strokeWidth="8" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={riskColor(level)} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <div>
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="font-mono text-3xl text-foreground">{score}</div>
        <RiskBadge level={level}>{level} risk</RiskBadge>
      </div>
    </div>
  );
}

export function SourceNote({ source, note }: { source: ScoreSource; note?: string }) {
  return (
    <div className="mb-6 rounded-md border border-border bg-muted px-4 py-2.5 text-xs text-muted-foreground">
      {source === "model" ? "Scored by your connected AI model." : "Scored by the built-in rule engine — connect your model service to use your trained models."}
      {note && <span className="ml-1">{note}</span>}
    </div>
  );
}

export function downloadFile(name: string, content: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
