import { Panel } from "@/components/app/ui-bits";
import type { BcccScore } from "@/lib/bccc";
import { bcccFeature, formatBcccInput, signedBcccImpact } from "@/lib/bccc-explanation";

export function BcccExplanation({ explanation }: { explanation: BcccScore["explanation"] }) {
  const { baseline, drivers, otherImpact } = explanation;
  const maxImpact = Math.max(1e-8, ...drivers.map((driver) => Math.abs(driver.contribution)));
  return (
    <Panel title="Why this score?">
      <p className="text-sm text-muted-foreground">
        TreeSHAP starts at <strong className="text-foreground">{baseline.toFixed(6)}</strong> and shows which features moved this transaction’s score up or down.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table aria-label="TreeSHAP feature contributions" className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 font-medium">Feature</th>
              <th scope="col" className="px-3 text-right font-medium">Model input</th>
              <th scope="col" className="text-right font-medium">Effect on score</th>
            </tr>
          </thead>
          <tbody>
            {drivers.map(({ feature, modelValue, contribution }) => (
              <tr key={feature} className="border-b border-border/60">
                <th scope="row" title={feature} className="py-2 text-left font-medium">{bcccFeature(feature).label}</th>
                <td className="px-3 text-right font-mono tabular-nums">{formatBcccInput(modelValue)}</td>
                <td className="py-2 text-right font-mono tabular-nums">
                  {signedBcccImpact(contribution)}
                  <div aria-hidden="true" className="ml-auto mt-1 h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:w-24">
                    <div
                      className={`ml-auto h-full rounded-full ${contribution > 0 ? "bg-destructive" : "bg-chart-2"}`}
                      style={{ width: `${100 * Math.abs(contribution) / maxImpact}%` }}
                    />
                  </div>
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row" colSpan={2} className="py-2 text-left font-medium">Remaining features combined</th>
              <td className="text-right font-mono tabular-nums">{signedBcccImpact(otherImpact)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
