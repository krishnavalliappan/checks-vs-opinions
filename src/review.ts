import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Bug } from "./bugs.ts";
import { resultsDirFor } from "./bugs.ts";
import { repoRoot, type AgentSpec, type Config } from "./config.ts";
import { parseCsv } from "./csv.ts";
import { appendRow } from "./env.ts";
import { parseFindings } from "./findings.ts";
import { writeFindingsTable } from "./findings-table.ts";
import { commandFor, runAgent } from "./harness.ts";
import { reviewPrompt } from "./prompt.ts";
import { RUN_COLUMNS, recordFailed, recordRun } from "./runlog.ts";
import { shellQuote } from "./sh.ts";
import { readyWorkspace } from "./workspace.ts";
import { workspacePath } from "./prepare.ts";
import { requireCanary } from "./doctor.ts";

export { RUN_COLUMNS };

export function runId(bug: Bug, reviewer: string, prompt: string, run: number): string {
  return `${bug.id}__${reviewer}__${prompt}__r${run}`;
}

export function runsCsvPath(cfg: Config): string {
  return join(cfg.resultsDir, "runs.csv");
}

/** Review rows of one bug in runs.csv. Run 1's rows predate the kind column and have it blank. */
export function reviewRuns(cfg: Config, bugId: string): Record<string, string>[] {
  return loadRuns(cfg).filter((r) => r.bug === bugId && (r.kind || "review") === "review");
}

export function loadRuns(cfg: Config): Record<string, string>[] {
  const f = runsCsvPath(cfg);
  return existsSync(f) ? parseCsv(readFileSync(f, "utf8")) : [];
}

/** Why a finished review must not be scored (failed CLI, timeout, plan limit, or web access), or undefined if it may. */
export function runFailure(exitCode: number, webRequests: number, timedOut = false, answer = "x"): string | undefined {
  if (timedOut) return "timed out";
  if (exitCode !== 0) return `failed (exit ${exitCode})`;
  if (webRequests > 0) return `made ${webRequests} web requests; the harness is not offline`;
  if (!answer.trim()) return "empty answer";
  return undefined;
}

export interface ReviewOptions {
  reviewers: AgentSpec[];
  prompts: string[];
  run: number;
  dryRun: boolean;
  force: boolean;
}

export async function review(cfg: Config, bug: Bug, opts: ReviewOptions): Promise<void> {
  if (!opts.dryRun) await requireCanary(cfg, opts.reviewers.map((r) => r.cli));
  const ws = opts.dryRun ? workspacePath(cfg.dataDir, bug.id) : await readyWorkspace(cfg, bug);
  const done = new Set(loadRuns(cfg).map((r) => r.run_id));
  for (const spec of opts.reviewers) {
    for (const variant of opts.prompts) {
      const id = runId(bug, spec.id, variant, opts.run);
      const dir = join(resultsDirFor(cfg, bug), "reviews", id.slice(bug.id.length + 2));
      const cmd = commandFor(cfg, spec, ws).map(shellQuote).join(" ");
      if (opts.dryRun) {
        console.log(`[dry-run] ${id}\n  cd ${ws}\n  ${cmd} < prompt.md\n  -> ${relative(repoRoot, dir)}/`);
        continue;
      }
      if (done.has(id) && !opts.force) {
        console.log(`skip ${id} (already in runs.csv; --force to redo)`);
        continue;
      }
      const prompt = await reviewPrompt(cfg, bug, ws, variant);
      console.log(`run  ${id} ...`);
      const r = await runAgent(cfg, spec, ws, prompt);
      const ident = { run_id: id, kind: "review" as const, bug: bug.id, set: bug.set, reviewer: spec.id, prompt: variant, run: opts.run };
      const failure = r.interrupted ? "interrupted" : runFailure(r.exitCode, r.webRequests, r.timedOut, r.answer);
      if (failure) {
        await recordFailed(cfg, dir, ident, r, prompt, ws, failure);
        throw new Error(`${id} ${failure}; logs kept in ${relative(repoRoot, dir)}/raw/failed/, not scored, and a rerun will retry it`);
      }
      const findings = parseFindings(r.answer);
      const meta = await recordRun(cfg, dir, ident, r, prompt, ws, { findings: findings.length });
      console.log(`     ${findings.length} findings, ${meta.wall_s}s, ${meta.input_tokens} in / ${meta.output_tokens} out tokens, ${meta.tool_calls} tool calls, ${meta.files_read} files read, raw ${Math.round(meta.raw_bytes / 1024)} KB`);
      appendRow(runsCsvPath(cfg), meta, RUN_COLUMNS);
    }
  }
  if (!opts.dryRun) await writeFindingsTable(cfg, bug);
}
