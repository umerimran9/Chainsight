import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { BatchRowAnalysis } from "@/components/app/BatchRowAnalysis";
import { BcccCsvUpload } from "@/components/app/BcccCsvUpload";
import { getBcccEvidence, scoreBcccHash } from "@/lib/analysis.functions";
import { bcccQuery, type BcccEvidence, type BcccScore } from "@/lib/bccc";
import { saveTransactionReview } from "@/lib/transaction-reviews";
import { useModuleState } from "@/lib/module-state";
import { PageHeader, Panel, Stat } from "@/components/app/ui-bits";
import { TransactionEvidence } from "@/components/app/TransactionEvidence";
import { BcccExplanation } from "@/components/app/BcccExplanation";
import { VerifiedBcccFeed } from "@/components/app/VerifiedBcccFeed";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/transactions")({
  validateSearch: (search: Record<string, unknown>): { batch?: string; row?: number; fromReview?: true } => {
    const batch = search["batch"];
    const row = search["row"];
    return typeof batch === "string" && batch.startsWith("batch:")
      && typeof row === "number" && Number.isSafeInteger(row) && row > 0
      ? { batch, row, ...(search["fromReview"] === true ? { fromReview: true as const } : {}) }
      : {};
  },
  head: () => ({
    meta: [
      { title: "Suspicious Transaction Detection — Chainsight" },
      { name: "description", content: "Investigate Ethereum transactions by hash and inspect live on-chain evidence." },
      { property: "og:title", content: "Suspicious Transaction Detection — Chainsight" },
      { property: "og:description", content: "Investigate Ethereum transactions by hash and inspect live on-chain evidence." },
    ],
  }),
  component: TransactionsPage,
});

function TransactionsPage() {
  const { batch, row, fromReview } = Route.useSearch();
  const [tab, setActiveTab] = useModuleState("transactions.tab", "live");
  const activeTab = ["live", "bccc", "csv"].includes(tab) ? tab : "live";

  if (batch && row) return <BatchRowAnalysis batchId={batch} row={row} fromReview={fromReview === true} />;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 1" title="Suspicious transaction detection" description="Detect suspicious activity on Ethereum and investigate transactions flagged for security review." />
      <Panel className="mb-6">
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="live">Live Ethereum Transactions</TabsTrigger>
            <TabsTrigger value="bccc">Transaction hash</TabsTrigger>
            <TabsTrigger value="csv">CSV / JSON upload</TabsTrigger>
          </TabsList>
          <TabsContent value="bccc" className="pt-4">
            <BcccLookup />
          </TabsContent>
          <TabsContent value="live" className="pt-4">
            <VerifiedBcccFeed />
          </TabsContent>
          <TabsContent value="csv" className="pt-4"><BcccCsvUpload /></TabsContent>
        </Tabs>
      </Panel>
    </div>
  );
}

const bcccExamples = [
  { label: "Alert example", hash: "0x999c2bdb82c20445c92a6393810703ee4686b8c4ba855129fa989418876a6653" },
  { label: "Below-threshold example", hash: "0xf36094854c9f67e817313abe8cab01732f8480fcc8c92cb494678d71793b527b" },
];

function BcccLookup() {
  const scoreHash = useServerFn(scoreBcccHash);
  const getEvidence = useServerFn(getBcccEvidence);
  const [hash, setHash] = useModuleState("transactions.hash.input", "");
  const [busy, setBusy] = useModuleState<"score" | "evidence" | null>("transactions.hash.busy", null);
  const [score, setScore] = useModuleState<BcccScore | null>("transactions.hash.score", null);
  const [evidence, setEvidence] = useModuleState<BcccEvidence | null>("transactions.hash.evidence", null);
  const [error, setError] = useModuleState<string | null>("transactions.hash.error", null);

  const changeHash = (value: string) => {
    setHash(value);
    setScore(null);
    setEvidence(null);
    setError(null);
  };

  async function lookup(mode: "score" | "evidence", value = hash) {
    const input = bcccQuery.safeParse({ hash: value });
    setError(null);
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Enter a valid Ethereum transaction hash.");
      return;
    }
    setBusy(mode);
    try {
      if (mode === "score") {
        const response = await scoreHash({ data: input.data });
        setScore(response.result);
        if (response.result) void saveTransactionReview(input.data.hash, { score: response.result });
        setError(response.error);
      } else {
        const response = await getEvidence({ data: input.data });
        setEvidence(response.result);
        if (response.result) void saveTransactionReview(input.data.hash, { evidence: response.result });
        setError(response.error);
      }
    } catch {
      setError(mode === "score" ? "The transaction risk score is unavailable." : "Etherscan transaction details is unavailable.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void lookup("score"); }}>
        <div className="min-w-0 basis-full lg:flex-1">
          <Label htmlFor="bccc-hash">Ethereum transaction hash</Label>
          <Input id="bccc-hash" className="mt-1.5 font-mono" placeholder="0x…" value={hash} onChange={(event) => changeHash(event.target.value)} disabled={busy !== null} />
        </div>
        <Button type="submit" disabled={!hash.trim() || busy !== null}>
          {busy === "score" && <Loader2 className="h-4 w-4 animate-spin" />}Assess transaction risk
        </Button>
        <Button type="button" variant="outline" onClick={() => void lookup("evidence")} disabled={!hash.trim() || busy !== null}>
          {busy === "evidence" && <Loader2 className="h-4 w-4 animate-spin" />}View Etherscan details
        </Button>
      </form>
      <div className="flex flex-wrap gap-2">
        {bcccExamples.map((example) => (
          <Button key={example.hash} type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => {
            changeHash(example.hash);
            void lookup("score", example.hash);
          }}>{example.label}</Button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {score && (
        <Panel title="Transaction risk assessment">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Risk score" value={score.score.toFixed(6)} />
            <Stat label="Alert threshold" value={score.threshold.toFixed(6)} />
            <Stat label="Decision" value={score.alert ? "Alert" : "Below threshold"} />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Ethereum block {score.blockNumber} · Risk assessment from archived transaction data
          </p>
        </Panel>
      )}
      {score && <BcccExplanation explanation={score.explanation} />}
      {evidence && <TransactionEvidence evidence={evidence} />}
    </div>
  );
}
