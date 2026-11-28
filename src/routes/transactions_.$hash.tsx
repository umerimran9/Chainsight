import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { TransactionReport } from "@/components/app/TransactionReport";
import { PageHeader, Panel } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { scoreBcccHash } from "@/lib/analysis.functions";
import { bcccQuery } from "@/lib/bccc";
import { saveTransactionReview } from "@/lib/transaction-reviews";

export const Route = createFileRoute("/transactions_/$hash")({
  head: () => ({ meta: [{ title: "Ethereum transaction analysis — Chainsight" }] }),
  loader: ({ params, context: { queryClient } }) => {
    const query = bcccQuery.safeParse({ hash: params.hash });
    if (!query.success) return { result: null, error: "Enter a valid Ethereum transaction hash." };
    return queryClient.fetchQuery({
      queryKey: ["bccc-transaction-analysis", query.data.hash],
      queryFn: () => scoreBcccHash({ data: query.data }),
      staleTime: (request) => request.state.data?.result ? Infinity : 0,
      gcTime: Infinity,
    });
  },
  pendingComponent: () => <p role="status" className="p-6 text-sm text-muted-foreground">Assessing transaction risk…</p>,
  component: TransactionAnalysis,
});

function TransactionAnalysis() {
  const { result, error } = Route.useLoaderData();
  useEffect(() => {
    if (result) void saveTransactionReview(result.hash, { score: result });
  }, [result]);
  return (
    <div className="mx-auto max-w-6xl">
      <Button variant="ghost" size="sm" asChild className="-ml-3 mb-3">
        <Link to="/transactions"><ArrowLeft aria-hidden="true" />Back to transactions</Link>
      </Button>
      <PageHeader eyebrow="Module 1" title="Transaction analysis" description="Review the risk assessment for this Ethereum transaction and the activity that influenced it." />
      {result ? <TransactionReport result={result} /> : (
        <Panel title="Transaction unavailable"><p role="alert" className="text-sm text-destructive">{error ?? "The transaction risk score is unavailable."}</p></Panel>
      )}
    </div>
  );
}
