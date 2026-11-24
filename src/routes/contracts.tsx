import type { FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { PageHeader, Panel } from "@/components/app/ui-bits";
import { ContractReview } from "@/components/app/ContractReview";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { scanContractCode } from "@/lib/analysis.functions";
import { diveQuery, type DiveReport } from "@/lib/dive";
import { useModuleState } from "@/lib/module-state";

export const Route = createFileRoute("/contracts")({
  head: () => ({ meta: [
    { title: "DIVE Smart Contract Vulnerability Detection — Chainsight" },
    { name: "description", content: "Scan an original DIVE Solidity contract with the frozen hybrid model." },
  ] }),
  component: ContractsPage,
});

function ContractsPage() {
  const scan = useServerFn(scanContractCode);
  const [code, setCode] = useModuleState("contracts.code", "");
  const [filename, setFilename] = useModuleState<string | null>("contracts.filename", null);
  const [pending, setPending] = useModuleState("contracts.pending", false);
  const [reading, setReading] = useModuleState("contracts.reading", false);
  const [error, setError] = useModuleState<string | null>("contracts.error", null);
  const [completed, setCompleted] = useModuleState<{ report: DiveReport; source: string } | null>("contracts.completed", null);

  async function openFile(file: File) {
    setError(null);
    setCompleted(null);
    setReading(true);
    try {
      if (!/\.sol$/i.test(file.name) || file.size > 800_000) throw new Error("Choose an original DIVE .sol file within the source limit.");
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
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || reading) return;
    setCompleted(null);
    const parsed = diveQuery.safeParse({ code, filename: filename ?? undefined });
    if (!parsed.success) {
      setError(parsed.error.issues[0]!.message);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const response = await scan({ data: parsed.data });
      setError(response.error);
      if (response.result) setCompleted({ report: response.result, source: code });
    } catch {
      setError("Could not reach the Chainsight server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <div className="mx-auto max-w-7xl">
    <PageHeader eyebrow="Module 2" title="Smart contract vulnerability detection" description="Check an original DIVE contract across eight vulnerability classes using the frozen hybrid model." />
    <Panel className="mb-6" title="Solidity source">
      <form className="space-y-3" onSubmit={submit}>
        <label className="flex flex-wrap items-center gap-3 text-sm">Upload a .sol file
          <input type="file" accept=".sol" disabled={pending || reading} className="text-xs" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void openFile(file);
          }} />
        </label>
        {filename && <p className="text-xs text-muted-foreground">Loaded {filename}</p>}
        <Textarea aria-label="Solidity source" rows={12} value={code} disabled={pending || reading} onChange={(event) => {
          setCode(event.target.value);
          setFilename(null);
          setCompleted(null);
          setError(null);
        }} className="font-mono text-xs leading-relaxed" placeholder="Paste original DIVE Solidity source" spellCheck={false} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">The scanner verifies the source against the retained DIVE dataset.</p>
          <Button type="submit" disabled={reading || pending || !code.trim()}>{pending && <Loader2 className="animate-spin" />}{pending ? "Scanning…" : "Scan contract"}</Button>
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </form>
    </Panel>
    {completed && <ContractReview key={completed.report.contract_id} filename={filename} report={completed.report} source={completed.source} />}
  </div>;
}
