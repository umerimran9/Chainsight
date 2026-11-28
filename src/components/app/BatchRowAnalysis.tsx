import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { TransactionReport } from "@/components/app/TransactionReport";
import { PageHeader, Panel } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { batchAnalysisKey, batchTransactionReport } from "@/lib/bccc";
import { useModuleState } from "@/lib/module-state";
import { readTransactionReview } from "@/lib/transaction-reviews";

export function BatchRowAnalysis({ batchId, row, fromReview }: { batchId: string; row: number; fromReview: boolean }) {
  const [, setActiveTab] = useModuleState("transactions.tab", "live");
  const analysis = useQuery({
    queryKey: batchAnalysisKey(batchId, row),
    queryFn: async () => {
      const saved = await readTransactionReview(batchId);
      if (saved?.kind !== "batch") return null;
      const scoredRow = saved.result.rows.find(item => item.row === row);
      return scoredRow ? batchTransactionReport(saved.result, scoredRow) : null;
    },
    enabled: typeof window !== "undefined",
    staleTime: query => query.state.data ? Infinity : 0,
    retry: false,
  });

  return <div className="mx-auto max-w-6xl">
    <Button variant="ghost" size="sm" asChild className="-ml-3 mb-3">
      {fromReview
        ? <Link to="/reviews" search={{ review: batchId }}><ArrowLeft aria-hidden="true" />Back to saved batch</Link>
        : <Link to="/transactions" search={{}} onClick={() => setActiveTab("csv")}><ArrowLeft aria-hidden="true" />Back to batch</Link>}
    </Button>
    <PageHeader eyebrow="Module 1" title="Transaction analysis"
      description="Review the risk assessment for this uploaded transaction and the activity that influenced it." />
    {analysis.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading transaction analysis…</p>
      : analysis.data ? <TransactionReport result={analysis.data} />
      : <Panel title="Transaction analysis unavailable">
        <p role="alert" className="text-sm text-destructive">The analysis for this batch row could not be loaded.</p>
      </Panel>}
  </div>;
}
