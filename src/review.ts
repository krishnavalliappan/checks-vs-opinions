import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Bug } from "./bugs.ts";
import { resultsDirFor } from "./bugs.ts";
import { repoRoot, type AgentSpec, type Config } from "./config.ts";
import { parseCsv, toCsv } from "./csv.ts";
import { parseFindings } from "./findings.ts";
import { commandFor, runAgent, sanitize } from "./harness.ts";
import { reviewPrompt } from "./prompt.ts";
import { shellQuote } from "./sh.ts";
import { readyWorkspace } from "./workspace.ts";
import { workspacePath } from "./prepare.ts";
import { requireCanary } from "./doctor.ts";

export const RUN_COLUMNS = [
  "run_id",
  "bug",
  "set",
  "reviewer",
  "prompt",
  "run",
  "cli",
  "cli_version",
  "node_version",
  "model_requested",
  "model_reported",
  "effort",
  "date",
  "started_at",
  "wall_s",
  "input_tokens",
  "cached_input_tokens",
  "output_tokens",
  "reasoning_tokens",
  "list_price_usd",
  "web_requests",
  "tool_calls",
  "exit_code",
  "findings",
  "dir",
];

export function runId(bug: Bug, reviewer: string, prompt: string, run: number): string {
  return `${bug.id}__${reviewer}__${prompt}__r${run}`;
}

export function runsCsvPath(cfg: Config): string {
  return join(cfg.resultsDir, "runs.csv");
}

export function loadRuns(cfg: Config): Record<string, string>[] {
  const f = runsCsvPath(cfg);
  return existsSync(f) ? parseCsv(readFileSync(f, "utf8")) : [];
}

/** Why a finished review must not be scored (failed CLI, plan limit, or web access), or undefined if it may. */
export function runFailure(exitCode: number, webRequests: number): string | undefined {
  if (exitCode !== 0) return `failed (exit ${exitCode})`;
  if (webRequests > 0) return `made ${webRequests} web requests; the harness is not offline`;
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
      const findings = parseFindings(r.answer);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "prompt.md"), prompt);
      writeFileSync(join(dir, "answer.md"), sanitize(r.answer) + "\n");
      writeFileSync(join(dir, "transcript.jsonl"), sanitize(r.transcript));
      const row = {
        run_id: id,
        bug: bug.id,
        set: bug.set,
        reviewer: spec.id,
        prompt: variant,
        run: opts.run,
        cli: r.cli,
        cli_version: r.cliVersion,
        node_version: process.version,
        model_requested: r.modelRequested,
        model_reported: r.modelReported,
        effort: r.effort,
        date: r.startedAt.slice(0, 10),
        started_at: r.startedAt,
        wall_s: (r.wallMs / 1000).toFixed(1),
        input_tokens: r.usage.input,
        cached_input_tokens: r.usage.cachedInput,
        output_tokens: r.usage.output,
        reasoning_tokens: r.usage.reasoning,
        list_price_usd: r.listPriceUsd ?? "",
        web_requests: r.webRequests,
        tool_calls: r.toolCalls.length,
        exit_code: r.exitCode,
        findings: findings.length,
        dir: relative(repoRoot, dir),
      };
      writeFileSync(join(dir, "meta.json"), JSON.stringify({ ...row, command: r.command.map(sanitize), tool_calls: r.toolCalls.map(sanitize) }, null, 2) + "\n");
      console.log(`     exit ${r.exitCode}, ${findings.length} findings, ${row.wall_s}s, ${r.usage.input} in / ${r.usage.output} out tokens, web requests ${r.webRequests}`);
      const failure = runFailure(r.exitCode, r.webRequests);
      if (failure) throw new Error(`${id} ${failure}; not recorded in runs.csv, so a rerun will retry it (see ${relative(repoRoot, dir)}/transcript.jsonl)`);
      const csv = runsCsvPath(cfg);
      if (!existsSync(csv)) writeFileSync(csv, RUN_COLUMNS.join(",") + "\n");
      appendFileSync(csv, toCsv([row], RUN_COLUMNS).split("\n")[1] + "\n");
    }
  }
}
