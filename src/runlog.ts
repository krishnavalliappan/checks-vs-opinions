import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { repoRoot, type Config } from "./config.ts";
import { appendRow, canaryStatus, machineInfo, sha256 } from "./env.ts";
import { saveRaw, type AgentRun } from "./harness.ts";
import { scrub, writeScrubbed } from "./scrub.ts";

export const RUN_COLUMNS = [
  "run_id",
  "kind",
  "bug",
  "set",
  "reviewer",
  "prompt",
  "run",
  "status",
  "cli",
  "cli_version",
  "harness_version",
  "model_requested",
  "model_reported",
  "effort",
  "prompt_sha256",
  "date",
  "started_at",
  "ended_at",
  "wall_s",
  "tool_time_s",
  "input_tokens",
  "cached_input_tokens",
  "cache_write_tokens",
  "output_tokens",
  "reasoning_tokens",
  "turns",
  "tool_calls",
  "tool_calls_failed",
  "tool_calls_denied",
  "network_blocked",
  "files_read",
  "web_requests",
  "list_price_usd",
  "rate_limit",
  "exit_code",
  "timed_out",
  "canary_status",
  "machine",
  "os",
  "node_version",
  "pnpm_version",
  "raw_bytes",
  "findings",
  "dir",
];

export interface RunIdentity {
  run_id: string;
  kind: "review" | "tagger" | "canary";
  bug: string;
  set: string;
  reviewer: string;
  prompt: string;
  run: number | string;
}

function lastRateLimit(r: AgentRun): string {
  const last = r.rateLimits.at(-1) as { status?: string; rateLimitType?: string; utilization?: number } | undefined;
  return last ? `${last.status ?? ""} ${last.rateLimitType ?? ""} ${last.utilization ?? ""}`.trim() : "";
}

/** The metadata row for one agent run (see DATA.md, runs.csv). */
export async function runMeta(cfg: Config, id: RunIdentity, r: AgentRun, prompt: string, extra: { findings?: number | string; dir: string; rawBytes: number; failure?: string }) {
  const m = await machineInfo();
  const toolMs = r.toolCalls.reduce((s, c) => s + (c.started_ms !== null && c.ended_ms !== null ? Math.max(0, c.ended_ms - c.started_ms) : 0), 0);
  return {
    ...id,
    status: extra.failure ? "failed" : "ok",
    cli: r.cli,
    cli_version: r.cliVersion,
    harness_version: m.harness_version,
    model_requested: r.modelRequested,
    model_reported: r.modelReported,
    effort: r.effort,
    prompt_sha256: sha256(prompt),
    date: r.startedAt.slice(0, 10),
    started_at: r.startedAt,
    ended_at: r.endedAt,
    wall_s: (r.wallMs / 1000).toFixed(1),
    tool_time_s: (toolMs / 1000).toFixed(1),
    input_tokens: r.usage.input,
    cached_input_tokens: r.usage.cachedInput,
    cache_write_tokens: r.usage.cacheWrite,
    output_tokens: r.usage.output,
    reasoning_tokens: r.usage.reasoning,
    turns: r.turns,
    tool_calls: r.toolCalls.length,
    tool_calls_failed: r.toolCalls.filter((c) => c.status === "error").length,
    tool_calls_denied: r.toolCalls.filter((c) => c.status === "denied").length,
    network_blocked: r.toolCalls.filter((c) => c.status === "blocked-network").length,
    files_read: r.filesRead.length,
    web_requests: r.webRequests,
    list_price_usd: r.listPriceUsd ?? "",
    rate_limit: lastRateLimit(r),
    exit_code: r.exitCode,
    timed_out: r.timedOut,
    canary_status: canaryStatus(cfg, r.cli),
    machine: m.machine,
    os: m.os,
    node_version: m.node_version,
    pnpm_version: m.pnpm_version,
    raw_bytes: extra.rawBytes,
    findings: extra.findings ?? "",
    dir: relative(repoRoot, extra.dir),
    ...(extra.failure ? { failure: extra.failure } : {}),
  };
}

/**
 * Saves one agent run: prompt.md, answer.md, raw/ (stream, stderr, line times, tool calls)
 * and meta.json, all scrubbed. Returns the metadata row.
 */
export async function recordRun(cfg: Config, dir: string, id: RunIdentity, r: AgentRun, prompt: string, ws: string, opts: { findings?: number; failure?: string } = {}) {
  mkdirSync(dir, { recursive: true });
  writeScrubbed(join(dir, "prompt.md"), prompt);
  writeFileSync(join(dir, "answer.md"), scrub(r.answer) + "\n");
  const rawBytes = saveRaw(dir, r, ws);
  const meta = await runMeta(cfg, id, r, prompt, { findings: opts.findings, dir, rawBytes, failure: opts.failure });
  const files = r.filesRead;
  writeFileSync(join(dir, "meta.json"), scrub(JSON.stringify({ ...meta, command: r.command, files_read_list: files }, null, 2)) + "\n");
  return meta;
}

/**
 * Keeps a failed or aborted run's logs in <runDir>/raw/failed/<time>/ and lists it in
 * results/failed-runs.csv. It is never scored.
 */
export async function recordFailed(cfg: Config, runDir: string, id: RunIdentity, r: AgentRun, prompt: string, ws: string, failure: string) {
  const dir = join(runDir, "raw", "failed", r.startedAt.replace(/[:.]/g, "-"));
  const meta = await recordRun(cfg, dir, id, r, prompt, ws, { failure });
  appendRow(join(cfg.resultsDir, "failed-runs.csv"), { ...meta, failure }, [...RUN_COLUMNS, "failure"]);
  return meta;
}
