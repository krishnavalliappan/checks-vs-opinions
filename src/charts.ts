import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadBugs, resultsDirFor } from "./bugs.ts";
import { repoRoot, type Config } from "./config.ts";
import { parseCsv, toCsv } from "./csv.ts";

/** 95% Wilson score interval for k successes out of n. */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export interface C1Row {
  bug: string;
  label: string;
  arm: "review" | "check";
  unit: string;
  n: number;
  caught: number;
  partial: number;
  missed: number;
  undecided: number;
  rate: string;
  low95: string;
  high95: string;
  status: string;
}

export const C1_COLUMNS = ["bug", "label", "arm", "unit", "n", "caught", "partial", "missed", "undecided", "rate", "low95", "high95", "status"];

export function c1Rows(cfg: Config): C1Row[] {
  const rows: C1Row[] = [];
  for (const bug of loadBugs(cfg).filter((b) => b.set === "pilot")) {
    const dir = resultsDirFor(cfg, bug);
    const scoresFile = join(dir, "scores.csv");
    const checkFile = join(dir, "check.json");
    if (!existsSync(scoresFile) || !existsSync(checkFile)) throw new Error(`${bug.id}: run review, tag and check first (${relative(repoRoot, dir)})`);
    const scores = parseCsv(readFileSync(scoresFile, "utf8"));
    const label = `${bug.repo.split("/")[1]}#${bug.pr} · ${bug.bucket} · pre-cutoff pilot`;
    const n = scores.length;
    const k = scores.filter((s) => s.outcome === "caught").length;
    const [lo, hi] = wilson(k, n);
    const allConfirmed = scores.every((s) => s.owner_confirmed === "yes" || s.owner_confirmed === "n/a");
    rows.push({
      bug: bug.id,
      label,
      arm: "review",
      unit: "AI reviews",
      n,
      caught: k,
      partial: scores.filter((s) => s.outcome === "partial").length,
      missed: scores.filter((s) => s.outcome === "missed").length,
      undecided: scores.filter((s) => s.outcome === "undecided").length,
      rate: (k / n).toFixed(3),
      low95: lo.toFixed(3),
      high95: hi.toFixed(3),
      status: allConfirmed ? "confirmed" : "draft: tags pending the owner's confirmation",
    });
    const chk = JSON.parse(readFileSync(checkFile, "utf8")) as { runs: { phase: string; status: string }[] };
    const right = chk.runs.filter((r) => (r.phase === "buggy" ? r.status === "failed" : r.status === "passed")).length;
    const [clo, chi] = wilson(right, chk.runs.length);
    rows.push({
      bug: bug.id,
      label,
      arm: "check",
      unit: "test runs (3 buggy must fail, 3 fixed must pass)",
      n: chk.runs.length,
      caught: right,
      partial: 0,
      missed: chk.runs.length - right,
      undecided: 0,
      rate: (right / chk.runs.length).toFixed(3),
      low95: clo.toFixed(3),
      high95: chi.toFixed(3),
      status: "measured",
    });
  }
  return rows;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function bar(r: C1Row): string {
  const pct = (v: string | number) => (Number(v) * 100).toFixed(1);
  const partialW = r.n ? (r.partial / r.n) * 100 : 0;
  const caughtW = Number(r.rate) * 100;
  const name = r.arm === "review" ? "AI review" : "Check";
  const what = r.arm === "review" ? `caught in ${r.caught} of ${r.n} reviews${r.partial ? `, partial in ${r.partial}` : ""}${r.undecided ? `, ${r.undecided} undecided` : ""}` : `right answer in ${r.caught} of ${r.n} runs`;
  return `<div class="c-row" data-bug="${esc(r.bug)}" data-arm="${r.arm}" data-n="${r.n}" data-caught="${r.caught}" data-partial="${r.partial}" data-rate="${r.rate}" data-low95="${r.low95}" data-high95="${r.high95}">
  <div class="c-name"><span class="arm arm-${r.arm}">${name}</span><span class="what">${esc(what)}</span></div>
  <svg class="c-bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${esc(name)}: ${esc(what)}">
    <rect class="track" x="0" y="2" width="100" height="6"/>
    <rect class="fill-${r.arm}" x="0" y="2" width="${caughtW.toFixed(2)}" height="6"/>
    <rect class="fill-partial" x="${caughtW.toFixed(2)}" y="2" width="${partialW.toFixed(2)}" height="6"/>
    <line class="ci" x1="${pct(r.low95)}" x2="${pct(r.high95)}" y1="5" y2="5"/>
    <line class="ci" x1="${pct(r.low95)}" x2="${pct(r.low95)}" y1="3" y2="7"/>
    <line class="ci" x1="${pct(r.high95)}" x2="${pct(r.high95)}" y1="3" y2="7"/>
  </svg>
  <div class="c-pct">${Math.round(caughtW)}%</div>
</div>`;
}

export function c1Html(rows: C1Row[]): string {
  const byBug = new Map<string, C1Row[]>();
  for (const r of rows) byBug.set(r.bug, [...(byBug.get(r.bug) ?? []), r]);
  const groups = [...byBug.values()]
    .map((rs) => `<section class="c-group"><h3>${esc(rs[0]?.label ?? "")}</h3>${rs.map(bar).join("\n")}</section>`)
    .join("\n");
  const draft = rows.some((r) => r.status.startsWith("draft"));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${draft ? "C1 draft" : "C1 pilot"}: who caught the bug?</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--paper-50:oklch(0.985 0.006 95);--paper-100:oklch(0.965 0.008 95);--paper-200:oklch(0.935 0.01 95);--paper-500:oklch(0.78 0.015 100);
--ink-900:oklch(0.18 0.02 145);--ink-600:oklch(0.45 0.02 145);--green-600:oklch(0.45 0.14 145);--amber:oklch(0.62 0.13 75);--red:oklch(0.58 0.22 28);
--font-sans:"IBM Plex Sans",ui-sans-serif,system-ui,sans-serif;--font-mono:"IBM Plex Mono",ui-monospace,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--paper-100);color:var(--ink-900);font-family:var(--font-sans);-webkit-font-smoothing:antialiased}
.wrap{max-width:760px;margin:0 auto;padding:48px 24px}
.k{font:500 12px/1 var(--font-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--green-600)}
h2{font:600 28px/1.2 var(--font-sans);letter-spacing:-.02em;margin:12px 0 8px}
.dek{font:400 16px/1.55 var(--font-sans);color:var(--ink-600);margin:0 0 24px;max-width:60ch}
figure{margin:0;padding:24px;border:1px solid var(--paper-500);background:var(--paper-50)}
.c-group h3{font:500 13px/1.4 var(--font-mono);color:var(--ink-600);margin:0 0 16px}
.c-group h3::before{content:"$ ";color:var(--green-600)}
.c-row{display:grid;grid-template-columns:1fr;gap:6px;margin:0 0 20px}
@media(min-width:640px){.c-row{grid-template-columns:240px 1fr 48px;gap:16px;align-items:center}}
.c-name{display:flex;flex-direction:column;gap:2px}
.arm{font:500 14px/1.3 var(--font-mono)}
.arm-check{color:var(--green-600)}
.what{font:400 13px/1.4 var(--font-sans);color:var(--ink-600)}
.c-bar{display:block;width:100%;height:22px}
.track{fill:var(--paper-200)}
.fill-review{fill:var(--ink-900)}.fill-check{fill:var(--green-600)}.fill-partial{fill:var(--amber)}
.ci{stroke:var(--red);stroke-width:1.2;vector-effect:non-scaling-stroke}
.c-pct{font:500 14px/1 var(--font-mono);text-align:right}
@media(max-width:639px){.c-pct{text-align:left}}
figcaption{margin-top:16px;font:400 13px/1.5 var(--font-sans);color:var(--ink-600)}
.fig-n{font-family:var(--font-mono);color:var(--ink-900)}
.draft{display:inline-block;margin-top:16px;padding:4px 8px;border:1px dashed var(--amber);font:500 12px/1.4 var(--font-mono);color:var(--ink-900)}
</style></head><body><main class="wrap">
<div class="k">checks-vs-opinions · C1 ${draft ? "draft" : "pilot"}</div>
<h2>Who caught the bug?</h2>
<p class="dek">One pilot bug, read two ways: AI reviews of the pull request on the day it was opened, and the maintainers' later regression test run on the buggy and fixed code.</p>
<figure>
${groups}
<figcaption><span class="fig-n">Figure C1 (${draft ? "draft" : "pilot, tags confirmed"}).</span> Bar = share caught. Amber = partial catch (not counted). Red whisker = 95% range (Wilson). Reviews: 3 reviewer setups × 2 prompts, 1 run each. Check: the fix's test, 3 runs on buggy code (must fail) and 3 on fixed code (must pass).</figcaption>
${draft ? '<div class="draft">DRAFT · tags not yet confirmed by Krishna</div>' : ""}
</figure>
</main></body></html>
`;
}

/** Reads the numbers back out of the drawn chart, so a chart can be checked against its CSV. */
export function readC1Html(html: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const m of html.matchAll(/<div class="c-row" ([^>]*)>/g)) {
    const attrs = Object.fromEntries([...(m[1] ?? "").matchAll(/data-([\w0-9]+)="([^"]*)"/g)].map((a) => [a[1] ?? "", a[2] ?? ""]));
    out.push(attrs);
  }
  return out;
}

export async function charts(cfg: Config, dryRun: boolean): Promise<boolean> {
  const dir = join(repoRoot, "charts");
  const csvFile = join(dir, "c1-pilot.csv");
  const htmlFile = join(dir, "c1-pilot.html");
  const rows = c1Rows(cfg);
  if (dryRun) {
    console.log(`[dry-run] would write ${relative(repoRoot, csvFile)} and ${relative(repoRoot, htmlFile)} with ${rows.length} bars`);
    return true;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(csvFile, toCsv(rows as unknown as Record<string, unknown>[], C1_COLUMNS));
  writeFileSync(htmlFile, c1Html(rows));
  const csv = parseCsv(readFileSync(csvFile, "utf8"));
  const drawn = readC1Html(readFileSync(htmlFile, "utf8"));
  const fields = ["bug", "arm", "n", "caught", "partial", "rate", "low95", "high95"];
  const problems: string[] = [];
  if (csv.length !== drawn.length) problems.push(`CSV has ${csv.length} rows, chart has ${drawn.length} bars`);
  csv.forEach((r, i) => {
    for (const f of fields) if (r[f] !== drawn[i]?.[f]) problems.push(`row ${i + 1} ${f}: CSV ${r[f]} vs chart ${drawn[i]?.[f]}`);
  });
  for (const r of csv) console.log(`  ${(r.bug ?? "").padEnd(12)} ${(r.arm ?? "").padEnd(7)} ${r.caught}/${r.n} caught (partial ${r.partial}), 95% range ${r.low95}-${r.high95}  [${r.status}]`);
  console.log(problems.length ? `chart check FAILED:\n  ${problems.join("\n  ")}` : `chart check: every bar matches ${relative(repoRoot, csvFile)}`);
  return problems.length === 0;
}
