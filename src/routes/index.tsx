import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, ArrowRight, FileCode2, Network } from "lucide-react";
import { PageHeader } from "@/components/app/ui-bits";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Chainsight — Blockchain Analyst Workbench" },
      { name: "description", content: "Score Ethereum transactions, scan smart contracts for 8 vulnerability classes, and trace money-laundering flows." },
      { property: "og:title", content: "Chainsight — Blockchain Analyst Workbench" },
      { property: "og:description", content: "Score Ethereum transactions, scan smart contracts, and trace money-laundering flows." },
    ],
  }),
  component: Index,
});

const MODULES = [
  { to: "/transactions", icon: Activity, title: "Suspicious Transactions", text: "Pull transactions from Etherscan, upload a CSV or enter them by hand. Each one gets a risk score and a breakdown of what drove it.", points: ["Etherscan address lookup", "CSV batch scoring", "Per-feature explanations"] },
  { to: "/contracts", icon: FileCode2, title: "Contract Vulnerabilities", text: "Paste Solidity code and scan it across eight vulnerability classes, with line-level findings and fixes.", points: ["8-label classification", "Radar and severity charts", "Exportable audit report"] },
  { to: "/aml", icon: Network, title: "Anti-Money Laundering", text: "Score a transaction hash or transfer ID covered by the Bybit dataset. Inspect linked transfer evidence and generate a Gemini report.", points: ["Bybit GraphSAGE classifier", "Transfer evidence", "Gemini reports"] },
] as const;

function Index() {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Overview" title="Blockchain analyst workbench" description="Three tools for investigating Ethereum activity. Pick a module to begin." />
      <div className="grid gap-5 md:grid-cols-3">
        {MODULES.map(({ to, icon: Icon, title, text, points }) => (
          <Link key={to} to={to} className="group flex flex-col rounded-lg border border-border bg-card p-6 shadow-soft transition-colors hover:border-ring">
            <div className="grid h-10 w-10 place-items-center rounded-md bg-accent text-accent-foreground"><Icon className="h-5 w-5" /></div>
            <h2 className="mt-5 text-xl text-card-foreground">{title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{text}</p>
            <ul className="mt-5 space-y-1.5 border-t border-border pt-4 text-sm text-foreground">
              {points.map((p) => <li key={p} className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-muted-foreground" />{p}</li>)}
            </ul>
            <span className="mt-6 inline-flex items-center gap-1 text-sm font-medium text-primary">Open module <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" /></span>
          </Link>
        ))}
      </div>
    </div>
  );
}
