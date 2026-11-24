import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { BcccCsvUpload } from "@/components/app/BcccCsvUpload";
import { getBcccEvidence, scoreBcccHash } from "@/lib/analysis.functions";
import { bcccQuery, type BcccEvidence, type BcccScore } from "@/lib/bccc";
import { useModuleState } from "@/lib/module-state";
import { PageHeader, Panel, Stat } from "@/components/app/ui-bits";
import { BcccExplanation } from "@/components/app/BcccExplanation";
import { BcccReplayDashboard } from "@/components/app/BcccReplayDashboard";
import { LiveTransactionFeed } from "@/components/app/LiveTransactionFeed";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/transactions")({
  head: () => ({
    meta: [
      { title: "Suspicious Transaction Detection — Chainsight" },
      { name: "description", content: "Score BCCC transactions by hash and inspect live Ethereum transaction evidence." },
      { property: "og:title", content: "Suspicious Transaction Detection — Chainsight" },
      { property: "og:description", content: "Score BCCC transactions by hash and inspect live Ethereum transaction evidence." },
    ],
  }),
  component: TransactionsPage,
});

function TransactionsPage() {
  const [tab, setActiveTab] = useModuleState("transactions.tab", "replay");
  const activeTab = ["replay", "live", "bccc", "csv"].includes(tab) ? tab : "replay";

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader eyebrow="Module 1" title="Suspicious transaction detection" description="Replay historical BCCC transactions with the tuned Random Forest and investigate individual detections." />
      <Panel className="mb-6">
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="replay">BCCC replay</TabsTrigger>
            <TabsTrigger value="live">Live Ethereum evidence</TabsTrigger>
            <TabsTrigger value="bccc">Transaction hash</TabsTrigger>
            <TabsTrigger value="csv">CSV upload</TabsTrigger>
          </TabsList>
          <TabsContent value="replay" className="pt-4">
            <BcccReplayDashboard />
          </TabsContent>
          <TabsContent value="bccc" className="pt-4">
            <BcccLookup />
          </TabsContent>
          <TabsContent value="live" className="pt-4">
            <LiveTransactionFeed />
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
        setError(response.error);
      } else {
        const response = await getEvidence({ data: input.data });
        setEvidence(response.result);
        setError(response.error);
      }
    } catch {
      setError(mode === "score" ? "The BCCC score is unavailable." : "Live Ethereum evidence is unavailable.");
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
          {busy === "score" && <Loader2 className="h-4 w-4 animate-spin" />}Score with BCCC
        </Button>
        <Button type="button" variant="outline" onClick={() => void lookup("evidence")} disabled={!hash.trim() || busy !== null}>
          {busy === "evidence" && <Loader2 className="h-4 w-4 animate-spin" />}Inspect live evidence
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
        <Panel title="BCCC Random Forest">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Model score" value={score.score.toFixed(6)} />
            <Stat label="Alert threshold" value={score.threshold.toFixed(6)} />
            <Stat label="Decision" value={score.alert ? "Alert" : "Below threshold"} />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Scored using {score.featureCount} fields from BCCC at block {score.blockNumber}. The model ranks risk against BCCC wallet-associated labels.
          </p>
        </Panel>
      )}
      {score && <BcccExplanation explanation={score.explanation} />}
      {evidence && (
        <Panel title="Live Ethereum evidence">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              ["Block", evidence.blockNumber],
              ["Gas used", evidence.features.gas_used],
              ["From", evidence.from],
              ["To", evidence.to ?? "Contract creation"],
              ["Value (wei)", evidence.features.value],
              ["Gas cost (wei)", evidence.features.total_gas_cost],
              ["Receipt logs", evidence.logCount],
              ["Receipt log topics", evidence.features.length_log],
            ].map(([label, value]) => (
              <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-all font-mono">{value}</dd></div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-muted-foreground">
            The receipt supports {Object.values(evidence.features).filter((value) => value !== null).length} candidate inputs out of {evidence.modelFeatureCount}. Live model scoring requires the full validated feature set.
          </p>
        </Panel>
      )}
    </div>
  );
}
