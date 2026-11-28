import { Link, useRouterState } from "@tanstack/react-router";
import { Activity, FileCode2, FolderOpen, LayoutGrid, Network } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { bcccQuery } from "@/lib/bccc";
import { useModuleState } from "@/lib/module-state";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutGrid },
  { to: "/transactions", label: "Suspicious Transactions", icon: Activity },
  { to: "/contracts", label: "Contract Vulnerabilities", icon: FileCode2 },
  { to: "/aml", label: "Anti-Money Laundering", icon: Network },
  { to: "/reviews", label: "Analysis Reviews", icon: FolderOpen },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [transaction, rememberTransaction] = useModuleState<string | null>("transactions.detail", null);
  useEffect(() => {
    if (path === "/transactions") {
      rememberTransaction(null);
    } else if (path.startsWith("/transactions/")) {
      const parsed = bcccQuery.safeParse({ hash: path.split("/")[2] });
      rememberTransaction(parsed.success ? parsed.data.hash : null);
    }
  }, [path, rememberTransaction]);

  return (
    <div className="min-h-screen bg-background lg:flex">
      <aside className="border-b border-sidebar-border bg-sidebar lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-primary font-mono text-sm text-primary-foreground">Cs</div>
          <div>
            <div className="font-display text-lg leading-none text-sidebar-foreground">Chainsight</div>
            <div className="mt-1 text-xs text-muted-foreground">Analyst workbench</div>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:pb-0">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              {...(to === "/transactions" && transaction
                ? { to: "/transactions/$hash" as const, params: { hash: transaction } }
                : { to })}
              activeOptions={{ exact: to === "/" }}
              className="flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              activeProps={{ className: "bg-sidebar-accent text-sidebar-accent-foreground font-medium" }}
            >
              <Icon className="h-4 w-4" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="hidden px-5 pt-8 text-xs leading-relaxed text-muted-foreground lg:block">
          Ethereum mainnet
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-5 py-8 lg:px-10">{children}</main>
    </div>
  );
}
