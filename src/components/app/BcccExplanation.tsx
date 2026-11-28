import { Panel } from "@/components/app/ui-bits";
import type { BcccScore } from "@/lib/bccc";
import { bcccFeature, formatBcccInput, signedBcccImpact } from "@/lib/bccc-explanation";

export function BcccExplanation({ explanation }: { explanation: BcccScore["explanation"] }) {
  const { drivers, otherImpact } = explanation;
  const maxImpact = Math.max(1e-8, ...drivers.map((driver) => Math.abs(driver.contribution)));
  return (
    <Panel title="Transaction risk signals">
      <p className="text-sm text-muted-foreground">
        Positive contributions raised the risk score. Negative contributions lowered it.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table aria-label="Transaction signals and their effect on the risk score" className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="py-2 font-medium">Transaction signal</th>
              <th scope="col" className="px-3 text-right font-medium">Value used</th>
              <th scope="col" className="text-right font-medium">Effect on score</th>
            </tr>
          </thead>
          <tbody>
            {drivers.map(({ feature, modelValue, contribution }) => {
              const signal = bcccFeature(feature);
              return (
                <tr key={feature} className="border-b border-border/60">
                  <th scope="row" className="py-2 text-left font-medium">{signal.label}</th>
                  <td className="px-3 text-right font-mono tabular-nums">
                    {formatBcccInput(modelValue)}{signal.logScaled && <span className="block font-sans text-xs text-muted-foreground">Log scale</span>}
                  </td>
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
              );
            })}
            <tr>
              <th scope="row" colSpan={2} className="py-2 text-left font-medium">Other signals combined</th>
              <td className="text-right font-mono tabular-nums">{signedBcccImpact(otherImpact)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
