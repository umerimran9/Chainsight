import type { DiveReport } from "./dive";

type Finding = DiveReport["predictions"][number]["label"];

const sources = import.meta.glob<string>(
  ["/01-original-no-flags/*.sol", "/02-original-flagged/*.sol", "/03-extra-multiple-findings/*.sol"],
  { query: "?raw", import: "default" },
);

function demo(folder: string, id: number, name: string, findings: Finding[]) {
  const filename = id + ".sol";
  return { filename, name, findings, loadSource: sources["/" + folder + "/" + filename] };
}

const baseline = "01-original-no-flags";
const flagged = "02-original-flagged";
const multi = "03-extra-multiple-findings";

export const contractDemoGroups = {
  "No findings": [
    demo(baseline, 32, "Baseline", []),
    demo(baseline, 162, "Baseline", []),
    demo(baseline, 522, "Baseline", []),
    demo(baseline, 559, "Baseline", []),
    demo(baseline, 635, "Baseline", []),
  ],
  "Single finding": [
    demo(flagged, 9, "Reentrancy", ["Reentrancy"]),
    demo(flagged, 39, "Access control", ["Access Control"]),
    demo(flagged, 1149, "Arithmetic", ["Arithmetic"]),
    demo(flagged, 17704, "Unchecked return values", ["Unchecked Return Values"]),
    demo(flagged, 7, "Denial of service", ["DoS"]),
    demo(flagged, 589, "Time manipulation", ["Time manipulation"]),
  ],
  "Multiple findings": [
    demo(flagged, 42, "Access control and arithmetic", ["Access Control", "Arithmetic"]),
    demo(flagged, 5449, "Access control and transaction ordering", ["Access Control", "Front Running"]),
    demo(flagged, 1936, "Reentrancy, access control and randomness", ["Reentrancy", "Access Control", "Bad Randomness"]),
    demo(flagged, 36, "Four findings", ["Reentrancy", "Access Control", "Arithmetic", "DoS"]),
    demo(multi, 475, "Five findings", ["Reentrancy", "Access Control", "Arithmetic", "Unchecked Return Values", "Time manipulation"]),
    demo(multi, 58, "Five findings", ["Reentrancy", "Arithmetic", "Unchecked Return Values", "DoS", "Time manipulation"]),
    demo(multi, 78, "Six findings", ["Reentrancy", "Access Control", "Arithmetic", "Unchecked Return Values", "DoS", "Time manipulation"]),
    demo(multi, 2323, "Six findings", ["Reentrancy", "Access Control", "Arithmetic", "DoS", "Front Running", "Time manipulation"]),
    demo(multi, 5005, "Six findings", ["Reentrancy", "Access Control", "Arithmetic", "DoS", "Bad Randomness", "Front Running"]),
    demo(multi, 9352, "Six findings", ["Access Control", "Arithmetic", "Unchecked Return Values", "DoS", "Bad Randomness", "Time manipulation"]),
  ],
};
