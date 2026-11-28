import pdfMake from "pdfmake/build/pdfmake";
import fonts from "pdfmake/build/vfs_fonts";
import type { Column, Content, ContentCanvas, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";

pdfMake.addVirtualFileSystem(fonts);

type Check = {
  name: string;
  category: string;
  score: number;
  threshold: number;
  flagged: boolean;
  impact: string;
  review: string;
  excerpts: { number: number; caption: string; text: string }[];
};

type SecurityReport = {
  filename: string | null;
  scannedAt: number | undefined;
  lines: number;
  compiler: string;
  checks: Check[];
};

const ink = "#182738";
const muted = "#4d6071";
const accent = "#17685e";
const flaggedColor = "#a3412d";
const border = "#dbe3e9";
const panel = "#f1f5f8";
const percent = (value: number) => (value * 100).toFixed(2) + "%";

function scoreBar(check: Check): ContentCanvas {
  const width = 230;
  return { canvas: [
    { type: "rect", x: 0, y: 6, w: width, h: 9, color: border },
    { type: "rect", x: 0, y: 6, w: width * check.score, h: 9, color: check.flagged ? flaggedColor : accent },
    { type: "line", x1: width * check.threshold, x2: width * check.threshold, y1: 3, y2: 18, lineWidth: 1.5, lineColor: ink },
  ] };
}

function finding(check: Check): Content {
  return {
    unbreakable: true,
    margin: [0, 0, 0, 16],
    stack: [
      { text: check.name, style: "finding" },
      { text: check.category + "  ·  " + percent(check.score) + " score  ·  " + percent(check.threshold) + " threshold", style: "meta" },
      { text: [{ text: "Business impact  ", bold: true }, check.impact], margin: [0, 6, 0, 3] },
      { text: [{ text: "What to review  ", bold: true }, check.review], margin: [0, 0, 0, 7] },
      ...check.excerpts.map((excerpt): Content => {
        const source = excerpt.text.trim();
        const text = source.length > 240 ? source.slice(0, 240) + "…" : source;
        return {
          margin: [0, 0, 0, 4],
          layout: "noBorders",
          table: {
            widths: ["*"],
            body: [[{
              fillColor: "#fff1d8",
              margin: [6, 2, 6, 2],
              stack: [
                { text: "Line " + excerpt.number + "  ·  " + excerpt.caption, color: muted, fontSize: 8 },
                { text, fontSize: 9, wordBreak: "break-all" },
              ],
            }]],
          },
        };
      }),
    ],
  };
}

function documentFor(report: SecurityReport): TDocumentDefinitions {
  const { checks, filename, scannedAt, lines, compiler } = report;
  const name = filename || "Submitted Solidity source";
  const flagged = checks.filter(check => check.flagged);
  const highest = Math.max(...checks.map(check => check.score));
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
    .format(scannedAt ?? Date.now());
  const cards = [
    ["Review status", flagged.length ? "Review required" : "Below thresholds"],
    ["Highest check score", percent(highest)],
    ["Checks flagged", flagged.length + " / " + checks.length],
  ] as const;

  return {
    info: { title: "Smart contract security report", author: "Chainsight", subject: name },
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [40, 36, 40, 40],
    defaultStyle: { font: "Roboto", fontSize: 10, color: ink },
    styles: {
      title: { fontSize: 27, bold: true, margin: [0, 4, 0, 7] },
      section: { fontSize: 16, bold: true, margin: [0, 0, 0, 7] },
      finding: { fontSize: 13, bold: true, margin: [0, 0, 0, 3] },
      meta: { fontSize: 9, color: muted },
    },
    footer: (page, count) => ({
      columns: [{ text: "Chainsight  ·  Smart contract security" }, { text: page + " / " + count, alignment: "right" }],
      margin: [40, 10, 40, 0],
      color: muted,
      fontSize: 8,
    }),
    content: [
      { text: "CHAINSIGHT", bold: true, color: accent, fontSize: 10, characterSpacing: 1.2 },
      { text: "Smart contract security report", style: "title" },
      { text: name, fontSize: 12, bold: true, wordBreak: "break-all", margin: [0, 0, 0, 4] },
      { text: (scannedAt === undefined ? "Exported " : "Scanned ") + date + "  ·  " + lines + " source lines  ·  Solidity " + compiler, style: "meta" },
      {
        margin: [0, 17, 0, 19],
        columns: cards.map<Column>(([label, value]) => ({
          width: "*",
          layout: "noBorders",
          table: {
            widths: ["*"],
            body: [[{
              fillColor: panel, margin: [9, 7, 9, 8],
              stack: [
                { text: label, style: "meta", margin: [0, 0, 0, 4] },
                { text: value, fontSize: 17, bold: true, color: label === "Review status" && flagged.length ? flaggedColor : ink },
              ],
            }]],
          },
        })),
        columnGap: 9,
      },
      { text: "Security check scores", style: "section" },
      { text: "Bars show the check score. The dark marker shows that check’s review threshold.", style: "meta", margin: [0, 0, 0, 8] },
      {
        layout: {
          hLineColor: () => border,
          hLineWidth: () => 0.55,
          vLineWidth: () => 0,
          paddingTop: () => 5,
          paddingBottom: () => 5,
        },
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [170, 235, 62, 70, "*"],
          body: [
            ["Security check", "Score scale  0–100", "Score", "Threshold", "Review outcome"]
              .map(text => ({ text, bold: true, color: muted, fillColor: panel })),
            ...checks.map<TableCell[]>(check => [
              { text: check.name, bold: true, margin: [0, 2, 0, 0] },
              scoreBar(check),
              { text: percent(check.score), margin: [0, 2, 0, 0] },
              { text: percent(check.threshold), margin: [0, 2, 0, 0] },
              { text: check.flagged ? "Flagged for review" : "Below threshold", bold: check.flagged, color: check.flagged ? flaggedColor : muted, margin: [0, 2, 0, 0] },
            ]),
          ],
        },
      },
      ...(flagged.length ? [
        { text: "Findings and source evidence", style: "section", pageBreak: "before" } satisfies Content,
        { text: "Highlighted excerpts mark source patterns to inspect for contract-level findings.", style: "meta", margin: [0, 0, 0, 14] } satisfies Content,
        ...flagged.map(finding),
        {
          unbreakable: true,
          margin: [0, 6, 0, 0],
          stack: [
            { text: "Fixes to review", style: "section" },
            { ul: flagged.map(check => check.name + " — " + check.review) },
          ],
        } satisfies Content,
      ] : [{ text: "No checks were flagged for review.", margin: [0, 13, 0, 0], color: muted } satisfies Content]),
    ],
  };
}

export async function downloadContractSecurityReport(report: SecurityReport) {
  const stem = (report.filename ?? "contract").replace(/\.sol$/i, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);
  await pdfMake.createPdf(documentFor(report)).download("chainsight-" + (stem || "contract") + "-security-report.pdf");
}
