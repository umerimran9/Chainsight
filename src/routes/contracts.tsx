import type { FormEvent } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { PageHeader, Panel } from "@/components/app/ui-bits";
import { ContractReview } from "@/components/app/ContractReview";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { scanContractCode } from "@/lib/analysis.functions";
import { diveLabel, diveQuery, type DiveQuery, type DiveReport } from "@/lib/dive";
import { contractDemoGroups } from "@/lib/contract-demos";
import { saveContractReview } from "@/lib/transaction-reviews";
import { useModuleState } from "@/lib/module-state";

export const Route = createFileRoute("/contracts")({
  head: () => ({ meta: [
    { title: "Smart Contract Vulnerability Detection — Chainsight" },
    { name: "description", content: "Review supported Solidity contracts for security weaknesses." },
  ] }),
  component: ContractsPage,
});

function ContractsPage() {
  const scan = useServerFn(scanContractCode);
  const [code, setCode] = useModuleState("contracts.code", "");
  const [filename, setFilename] = useModuleState<string | null>("contracts.filename", null);
  const [demoFilename, setDemoFilename] = useModuleState("contracts.demo", "");
  const [pending, setPending] = useModuleState("contracts.pending", false);
  const [reading, setReading] = useModuleState("contracts.reading", false);
  const [error, setError] = useModuleState<string | null>("contracts.error", null);
  const [completed, setCompleted] = useModuleState<{ report: DiveReport; source: string; scannedAt?: number } | null>("contracts.completed", null);

  const selectedDemo = Object.values(contractDemoGroups).flat().find(demo => demo.filename === demoFilename);
  const busy = pending || reading;

  async function openFile(file: File) {
    setError(null);
    setCompleted(null);
    setReading(true);
    try {
      if (!/\.sol$/i.test(file.name) || file.size > 800_000) throw new Error("Choose a Solidity .sol file within the upload size limit.");
      const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const parsed = diveQuery.safeParse({ code: source, filename: file.name });
      if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
      setCode(source);
      setFilename(file.name);
    } catch (failure) {
      setError(failure instanceof TypeError ? "The file could not be read as UTF-8 Solidity source." : (failure as Error).message);
    } finally {
      setReading(false);
    }
  }
  async function scanSource(input: DiveQuery) {
    setCompleted(null);
    const parsed = diveQuery.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]!.message);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const response = await scan({ data: parsed.data });
      setError(response.error);
      if (response.result) {
        void saveContractReview(response.result, parsed.data.code, parsed.data.filename);
        setCompleted({ report: response.result, source: parsed.data.code, scannedAt: Date.now() });
      }
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy) void scanSource({ code, filename: filename ?? undefined });
  }

  async function runDemo() {
    if (busy || !selectedDemo) return;
    setError(null);
    setReading(true);
    try {
      if (!selectedDemo.loadSource) throw new Error("Demo source unavailable");
      const source = await selectedDemo.loadSource();
      setCode(source);
      setFilename(selectedDemo.filename);
      await scanSource({ code: source, filename: selectedDemo.filename });
    } catch {
      setError("Could not load the demo contract. Try again.");
    } finally {
      setReading(false);
    }
  }

  return <div className="mx-auto max-w-7xl">
    <PageHeader eyebrow="Module 2" title="Smart contract vulnerability detection" description="Check supported Solidity contracts for eight types of security weaknesses and inspect the relevant source code."
      right={completed && <Button variant="outline" asChild><Link to="/reviews" search={{ review: "contract:" + completed.report.contract_id }}>Open saved contract review</Link></Button>} />
    <Panel className="mb-6" title="Solidity source">
      <form className="space-y-3" onSubmit={submit}>
        <div className="space-y-2 border-b border-border pb-4">
          <label htmlFor="contract-demo" className="block text-sm font-medium">Try a demo contract</label>
          <div className="flex flex-wrap gap-2">
            <select id="contract-demo" value={selectedDemo?.filename ?? ""} onChange={event => setDemoFilename(event.target.value)} disabled={busy}
              className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="">Choose a demo</option>
              {Object.entries(contractDemoGroups).map(([group, demos]) => (
                <optgroup key={group} label={group}>
                  {demos.map(demo => <option key={demo.filename} value={demo.filename}>{demo.name} · {demo.filename}</option>)}
                </optgroup>
              ))}
            </select>
            <Button type="button" variant="outline" disabled={busy || !selectedDemo} onClick={() => void runDemo()}>Run demo</Button>
          </div>
          {selectedDemo && <p className="text-xs text-muted-foreground">Expected findings · {selectedDemo.findings.map(diveLabel).join(", ") || "None"}</p>}
        </div>
        <label className="flex flex-wrap items-center gap-3 text-sm">Upload a .sol file
          <input type="file" accept=".sol" disabled={busy} className="text-xs" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void openFile(file);
          }} />
        </label>
        {filename && <p className="text-xs text-muted-foreground">Loaded {filename}</p>}
        <Textarea aria-label="Solidity source" rows={12} value={code} disabled={busy} onChange={(event) => {
          setCode(event.target.value);
          setFilename(null);
          setCompleted(null);
          setError(null);
        }} className="font-mono text-xs leading-relaxed" placeholder="Paste Solidity source" spellCheck={false} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Keep the original filename when uploading. Completed scans and their source are saved in this browser.</p>
          <Button type="submit" disabled={busy || !code.trim()}>{pending && <Loader2 className="animate-spin" />}{pending ? "Scanning…" : "Scan contract"}</Button>
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </form>
    </Panel>
    {completed && <ContractReview key={completed.report.contract_id} filename={filename} report={completed.report} source={completed.source} scannedAt={completed.scannedAt} />}
  </div>;
}
