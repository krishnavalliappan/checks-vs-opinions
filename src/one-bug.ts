import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { repoRoot } from "./config.ts";
import { toCsv } from "./csv.ts";
import { sanitize } from "./harness.ts";
import { git, run } from "./sh.ts";

const DIR = "e3-one-bug-two-runs";
const TEST = `${DIR}/audit-score.test.ts`;
const CODE = `${DIR}/audit-score.ts`;

export interface OneBugRun {
  run: number;
  label: string;
  sha: string;
  subject: string;
  status: "failed" | "passed";
  passed: number;
  failed: number;
  failing_test: string;
  expected: string;
  received: string;
  exit_code: number;
  output: string;
}

const FAILING_TEST = "does not count n/a items against the score";

/**
 * What is wrong with a replay, if anything. Run 1 must fail on the n/a test with
 * expected 100 and received 50; run 2 must exit 0 and pass every test that run 1 ran.
 */
export function replayProblems(runs: Pick<OneBugRun, "status" | "failing_test" | "expected" | "received" | "exit_code" | "passed" | "failed">[]): string[] {
  const [a, b] = runs;
  if (!a || !b) return ["expected two runs"];
  const problems: string[] = [];
  if (a.status !== "failed" || a.failing_test !== FAILING_TEST || a.expected !== "100" || a.received !== "50")
    problems.push(`run 1 must fail "${FAILING_TEST}" with expected 100, got 50 (got: ${a.status} "${a.failing_test}" expected ${a.expected || "-"} got ${a.received || "-"})`);
  const total = a.passed + a.failed;
  if (b.exit_code !== 0 || b.status !== "passed" || b.failed !== 0 || b.passed !== total || total === 0)
    problems.push(`run 2 must exit 0 and pass all ${total} tests (got exit ${b.exit_code}, ${b.passed} passed, ${b.failed} failed)`);
  return problems;
}

interface VitestJson {
  numPassedTests?: number;
  numFailedTests?: number;
  testResults?: { assertionResults?: { title?: string; status?: string; failureMessages?: string[] }[] }[];
}

/** Reads the vitest JSON report: counts, the first failing test, and its expected and received values. */
export function summarize(json: VitestJson): Pick<OneBugRun, "status" | "passed" | "failed" | "failing_test" | "expected" | "received"> {
  const failedTest = (json.testResults ?? []).flatMap((f) => f.assertionResults ?? []).find((a) => a.status === "failed");
  const m = /expected (\S+) to (?:be|equal) (\S+)/.exec(failedTest?.failureMessages?.[0] ?? "");
  const failed = json.numFailedTests ?? 0;
  return {
    status: failed > 0 ? "failed" : "passed",
    passed: json.numPassedTests ?? 0,
    failed,
    failing_test: failedTest?.title ?? "",
    received: m?.[1] ?? "",
    expected: m?.[2] ?? "",
  };
}

async function findCommits(): Promise<{ testSha: string; fixSha: string }> {
  const added = (await git(repoRoot, ["log", "--diff-filter=A", "--format=%H", "--", TEST])).trim().split("\n").filter(Boolean);
  const testSha = added.at(-1);
  if (!testSha) throw new Error(`no commit adds ${TEST}`);
  const after = (await git(repoRoot, ["log", "--reverse", "--format=%H", `${testSha}..HEAD`, "--", CODE])).trim().split("\n").filter(Boolean);
  const fixSha = after[0];
  if (!fixSha) throw new Error(`no commit changes ${CODE} after the test commit ${testSha.slice(0, 7)}`);
  return { testSha, fixSha };
}

async function runAt(n: number, label: string, sha: string): Promise<OneBugRun> {
  const wt = join(repoRoot, ".cvo-tmp", `one-bug-${n}`);
  await run("git", ["worktree", "remove", "--force", wt], { cwd: repoRoot });
  rmSync(wt, { recursive: true, force: true });
  await git(repoRoot, ["worktree", "add", "--quiet", "--detach", wt, sha]);
  try {
    const jsonOut = join(wt, ".vitest.json");
    const vitest = join(repoRoot, "node_modules", ".bin", "vitest");
    const args = ["run", TEST, "--root", wt, "--maxWorkers=2", "--reporter=default", "--reporter=json", `--outputFile.json=${jsonOut}`];
    const r = await run(vitest, args, { cwd: wt, env: { ...process.env, FORCE_COLOR: "0", CI: "true" } });
    if (!existsSync(jsonOut)) throw new Error(`vitest wrote no report at ${sha.slice(0, 7)}:\n${r.stdout}${r.stderr}`);
    const s = summarize(JSON.parse(readFileSync(jsonOut, "utf8")) as VitestJson);
    const subject = (await git(repoRoot, ["show", "-s", "--format=%s", sha])).trim();
    const output = sanitize(`$ pnpm exec vitest run ${TEST}   # at ${sha.slice(0, 7)} ${subject}\n${r.stdout}${r.stderr}`.replaceAll(wt, "."));
    return { run: n, label, sha, subject, ...s, exit_code: r.code, output };
  } finally {
    await run("git", ["worktree", "remove", "--force", wt], { cwd: repoRoot });
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function c4Html(runs: OneBugRun[]): string {
  const panel = (r: OneBugRun) => {
    const ok = r.status === "passed";
    const lines = [
      `<span class="p">$</span> vitest run audit-score.test.ts`,
      ok
        ? `<span class="ok">✓</span> does not count n/a items against the score`
        : `<span class="bad">×</span> ${esc(r.failing_test)}`,
      ok ? `<span class="ok">✓</span> scores half when one of two items fails` : `  expected <b>${esc(r.expected)}</b>, got <b class="bad">${esc(r.received)}</b>`,
      "",
      `<span class="${ok ? "ok" : "bad"}">${ok ? "PASS" : "FAIL"}</span>  Tests ${r.failed ? `${r.failed} failed | ` : ""}${r.passed} passed`,
    ];
    return `<section class="term" data-run="${r.run}" data-sha="${r.sha.slice(0, 7)}" data-status="${r.status}" data-expected="${esc(r.expected)}" data-received="${esc(r.received)}" data-passed="${r.passed}" data-failed="${r.failed}">
  <header><span class="dots"><i></i><i></i><i></i></span><span>run ${r.run} · ${esc(r.label)} · ${r.sha.slice(0, 7)}</span></header>
  <pre>${lines.join("\n")}</pre>
  <p class="sub">${esc(r.subject)}</p>
</section>`;
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>C4: one bug, two runs</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--paper-50:oklch(0.985 0.006 95);--paper-100:oklch(0.965 0.008 95);--paper-500:oklch(0.78 0.015 100);
--ink-900:oklch(0.18 0.02 145);--ink-600:oklch(0.45 0.02 145);--green-600:oklch(0.45 0.14 145);--green-dk:oklch(0.79 0.2 135);
--night-900:oklch(0.155 0.016 155);--night-800:oklch(0.2 0.018 155);--night-700:oklch(0.31 0.025 150);--fog-100:oklch(0.92 0.012 105);--fog-400:oklch(0.66 0.018 120);
--red-dk:oklch(0.72 0.17 25);--font-sans:"IBM Plex Sans",ui-sans-serif,system-ui,sans-serif;--font-mono:"IBM Plex Mono",ui-monospace,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--paper-100);color:var(--ink-900);font-family:var(--font-sans);-webkit-font-smoothing:antialiased}
.wrap{max-width:860px;margin:0 auto;padding:48px 24px}
.k{font:500 12px/1 var(--font-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--green-600)}
h2{font:600 28px/1.2 var(--font-sans);letter-spacing:-.02em;margin:12px 0 8px}
.dek{font:400 16px/1.55 var(--font-sans);color:var(--ink-600);margin:0 0 24px;max-width:62ch}
figure{margin:0;padding:24px;border:1px solid var(--paper-500);background:var(--paper-50)}
.runs{display:grid;grid-template-columns:1fr;gap:16px}
@media(min-width:720px){.runs{grid-template-columns:1fr 1fr}}
.term{background:var(--night-900);color:var(--fog-100);border:1px solid var(--night-700);box-shadow:4px 4px 0 var(--paper-500)}
.term header{display:flex;gap:12px;align-items:center;padding:10px 14px;background:var(--night-800);border-bottom:1px solid var(--night-700);font:500 12px/1 var(--font-mono);color:var(--fog-400)}
.dots{display:flex;gap:6px}.dots i{width:9px;height:9px;border-radius:50%;background:var(--night-700);display:block}
.term pre{margin:0;padding:16px;font:400 13px/1.7 var(--font-mono);white-space:pre-wrap}
.term b{font-weight:500}.p{color:var(--green-dk)}.ok{color:var(--green-dk)}.bad{color:var(--red-dk)}
.sub{margin:0;padding:0 16px 14px;font:400 12px/1.4 var(--font-mono);color:var(--fog-400)}
figcaption{margin-top:16px;font:400 13px/1.5 var(--font-sans);color:var(--ink-600)}
.fig-n{font-family:var(--font-mono);color:var(--ink-900)}
</style></head><body><main class="wrap">
<div class="k">checks-vs-opinions · C4</div>
<h2>One bug, two runs</h2>
<p class="dek">An audit score where "n/a" quietly counts as "no". The test came first and failed. Then the fix, and the same test passed. Same command, same answer every time.</p>
<figure>
<div class="runs">
${runs.map(panel).join("\n")}
</div>
<figcaption><span class="fig-n">Figure C4.</span> auditScore(["yes", "n/a"]) should be 100. Run 1 is the commit that added the test; run 2 is the fix commit. Made-up example; real terminal output in e3-one-bug-two-runs/runs/.</figcaption>
</figure>
</main></body></html>
`;
}

export function readC4Html(html: string): Record<string, string>[] {
  return [...html.matchAll(/<section class="term" ([^>]*)>/g)].map((m) =>
    Object.fromEntries([...(m[1] ?? "").matchAll(/data-([\w]+)="([^"]*)"/g)].map((a) => [a[1] ?? "", a[2] ?? ""])),
  );
}

export async function oneBug(dryRun: boolean): Promise<boolean> {
  const { testSha, fixSha } = await findCommits();
  if (dryRun) {
    console.log(`[dry-run] run ${TEST} at ${testSha.slice(0, 7)} (test commit, must FAIL) and at ${fixSha.slice(0, 7)} (fix commit, must PASS), each in a throwaway git worktree`);
    return true;
  }
  const runs = [await runAt(1, "test commit", testSha), await runAt(2, "fix commit", fixSha)];
  const outDir = join(repoRoot, DIR, "runs");
  mkdirSync(outDir, { recursive: true });
  for (const r of runs) {
    writeFileSync(join(outDir, `run-${r.run}-${r.label.replace(" ", "-")}.txt`), r.output);
    console.log(r.output.split("\n").filter((l) => /\$|✓|×|AssertionError|^[-+] \d|Tests\s/.test(l)).join("\n"));
    console.log(`-> run ${r.run} (${r.label} ${r.sha.slice(0, 7)}): ${r.status.toUpperCase()}${r.expected ? `, expected ${r.expected} got ${r.received}` : ""}\n`);
  }
  const rows = runs.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "output")));
  writeFileSync(join(outDir, "summary.json"), JSON.stringify({ test: TEST, date: new Date().toISOString(), node: process.version, runs: rows }, null, 2) + "\n");
  const chartsDir = join(repoRoot, "charts");
  mkdirSync(chartsDir, { recursive: true });
  const cols = ["run", "label", "sha", "subject", "status", "exit_code", "passed", "failed", "failing_test", "expected", "received"];
  writeFileSync(join(chartsDir, "c4-one-bug-two-runs.csv"), toCsv(rows as unknown as Record<string, unknown>[], cols));
  const htmlFile = join(chartsDir, "c4-one-bug-two-runs.html");
  writeFileSync(htmlFile, c4Html(runs));
  const drawn = readC4Html(readFileSync(htmlFile, "utf8"));
  const problems: string[] = [];
  runs.forEach((r, i) => {
    const d = drawn[i] ?? {};
    for (const [k, v] of Object.entries({ status: r.status, expected: r.expected, received: r.received, passed: String(r.passed), failed: String(r.failed), sha: r.sha.slice(0, 7) }))
      if (d[k] !== v) problems.push(`run ${r.run} ${k}: data ${v} vs chart ${d[k]}`);
  });
  problems.push(...replayProblems(runs));
  console.log(problems.length ? `one-bug check FAILED:\n  ${problems.join("\n  ")}` : `one-bug: FAIL then PASS, as expected; C4 matches ${relative(repoRoot, join(chartsDir, "c4-one-bug-two-runs.csv"))}`);
  return problems.length === 0;
}
