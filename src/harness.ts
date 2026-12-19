import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { AgentSpec, Config } from "./config.ts";
import { scrub } from "./scrub.ts";
import { run, which } from "./sh.ts";

export type ToolStatus = "ok" | "error" | "denied" | "blocked-network";

/** One tool call the agent made, with its arguments, result and timing. */
export interface ToolCall {
  seq: number;
  id: string;
  tool: string;
  input: unknown;
  output: string;
  status: ToolStatus;
  exit_code: number | null;
  started_ms: number | null;
  ended_ms: number | null;
  files: string[];
}

export interface AgentRun {
  cli: string;
  cliVersion: string;
  modelRequested: string;
  modelReported: string;
  effort: string;
  startedAt: string;
  endedAt: string;
  wallMs: number;
  exitCode: number;
  timedOut: boolean;
  interrupted?: boolean;
  answer: string;
  /** The CLI's stdout exactly as received (JSONL events). */
  stream: string;
  stderr: string;
  /** For each stdout line, ms after start when it arrived. */
  lineTimes: number[];
  usage: { input: number; cachedInput: number; cacheWrite: number; output: number; reasoning: number };
  turns: number;
  listPriceUsd: number | null;
  webRequests: number;
  toolCalls: ToolCall[];
  filesRead: string[];
  rateLimits: unknown[];
  command: string[];
}

export async function cliVersion(cli: string): Promise<string> {
  const r = await run(cli, ["--version"]);
  return r.stdout.trim().split("\n").pop() ?? "";
}

/** Kept for older call sites: the privacy scrub. */
export const sanitize = scrub;

const NETWORK_BLOCKED = /could not resolve host|network is unreachable|name or service not known|getaddrinfo|ENOTFOUND|EAI_AGAIN|connection refused/i;
const SANDBOX_DENIED = /command denied by sandbox|operation not permitted|permission denied|haven't granted|outside allowed working directories/i;
const NETWORK_CMD = /\b(curl|wget|nc|ssh|git\s+(fetch|clone|pull|ls-remote)|npm\s+(view|info)|pnpm\s+(view|info)|https?:\/\/)/i;

async function codexInstallDir(): Promise<string> {
  const bin = await which("codex");
  if (!bin) throw new Error("codex is not on PATH");
  let dir = dirname(realpathSync(bin));
  while (dir !== dirname(dir) && !existsSync(join(dir, "package.json"))) dir = dirname(dir);
  return dir;
}

/**
 * A separate CODEX_HOME so no personal instructions, skills or MCP servers load. It holds
 * only a link to the owner's login and a config with a read-only permission profile
 * for the workspace. The link is removed after each run.
 */
async function codexHome(cfg: Config, ws: string): Promise<{ home: string; cleanup: () => void }> {
  const home = join(cfg.dataDir, "codex-home");
  mkdirSync(home, { recursive: true });
  const realAuth = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "auth.json");
  const link = join(home, "auth.json");
  rmSync(link, { force: true });
  symlinkSync(realAuth, link);
  const install = await codexInstallDir();
  const q = (s: string) => JSON.stringify(s);
  writeFileSync(join(home, "config.toml"), codexConfig(q(realpathSync(ws)), q(install)));
  const cleanup = () => {
    if (!existsSync(link) && !isLink(link)) return;
    if (isLink(link)) {
      rmSync(link);
    } else {
      // Codex replaced the link with a refreshed login: hand it back to the real location.
      renameSync(link, realAuth);
    }
  };
  return { home, cleanup };
}

export function codexConfig(wsQuoted: string, installQuoted: string): string {
  return [
    'approval_policy = "never"',
    'web_search = "disabled"',
    'default_permissions = "cvo-review"',
    "",
    "[skills]",
    "enabled = false",
    "include_instructions = false",
    "",
    "[permissions.cvo-review.filesystem]",
    '":minimal" = "read"',
    `${wsQuoted} = "read"`,
    `${installQuoted} = "read"`,
    "",
  ].join("\n");
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

export function codexArgs(cfg: Config, spec: AgentSpec, ws: string): string[] {
  return [
    "exec",
    "--json",
    "--ephemeral",
    "--skip-git-repo-check",
    "--no-subagents",
    "-C",
    ws,
    "-m",
    spec.model,
    "-c",
    `model_reasoning_effort=${spec.effort}`,
    ...cfg.harness.codexDisabledFeatures.flatMap((f) => ["--disable", f]),
    "-",
  ];
}

export function claudeArgs(cfg: Config, spec: AgentSpec): string[] {
  return [
    "-p",
    "--safe-mode",
    "--strict-mcp-config",
    "--tools",
    cfg.harness.claudeTools,
    "--disallowed-tools",
    cfg.harness.claudeDisallowedTools,
    "--permission-prompts",
    "none",
    "--model",
    spec.model,
    "--effort",
    spec.effort,
    "--output-format",
    "stream-json",
    "--verbose",
  ];
}

export function commandFor(cfg: Config, spec: AgentSpec, ws: string): string[] {
  return spec.cli === "codex" ? ["codex", ...codexArgs(cfg, spec, ws)] : ["claude", ...claudeArgs(cfg, spec)];
}

/** Paths in a shell command that are files inside the workspace (what the agent read). */
export function filesInCommand(command: string, ws: string): string[] {
  const out = new Set<string>();
  for (const raw of command.split(/[\s;|&<>()"'`]+/)) {
    const tok = raw.replace(/:\d+(?:[-,]\d+)?$/, "");
    if (!tok || tok.startsWith("-") || tok.length > 300) continue;
    const abs = isAbsolute(tok) ? tok : resolve(ws, tok);
    const rel = relative(ws, abs);
    if (rel.startsWith("..") || isAbsolute(rel) || rel === "") continue;
    try {
      if (statSync(abs).isFile()) out.add(rel);
    } catch {
      continue;
    }
  }
  return [...out];
}

function classify(output: string, exitCode: number | null, command: string): ToolStatus {
  if (NETWORK_CMD.test(command) && NETWORK_BLOCKED.test(output)) return "blocked-network";
  if (SANDBOX_DENIED.test(output)) return "denied";
  return exitCode === 0 || exitCode === null ? "ok" : "error";
}

interface CodexItem {
  id?: string;
  type?: string;
  text?: string;
  phase?: string;
  command?: string;
  aggregated_output?: string;
  exit_code?: number | null;
  status?: string;
  query?: string;
}
interface CodexEvent {
  type?: string;
  item?: CodexItem;
  usage?: { input_tokens?: number; cached_input_tokens?: number; cache_write_input_tokens?: number; output_tokens?: number; reasoning_output_tokens?: number };
  error?: { message?: string };
  message?: string;
}

/** Reads a `codex exec --json` stream: answer, tokens, turns and every command with its output and timing. */
export function parseCodexStream(stream: string, lineTimes: number[], ws: string) {
  const usage = { input: 0, cachedInput: 0, cacheWrite: 0, output: 0, reasoning: 0 };
  let answer = "";
  let webRequests = 0;
  let turns = 0;
  const started = new Map<string, number | null>();
  const calls: ToolCall[] = [];
  stream.split("\n").forEach((line, i) => {
    if (!line.startsWith("{")) return;
    let e: CodexEvent;
    try {
      e = JSON.parse(line) as CodexEvent;
    } catch {
      return;
    }
    const t = lineTimes[i] ?? null;
    const it = e.item;
    if (e.type === "turn.started") turns++;
    if (e.type === "item.started" && it?.id) started.set(it.id, t);
    if (e.type === "item.completed" && it?.type === "agent_message" && it.phase !== "commentary") answer = it.text ?? "";
    if (e.type === "item.completed" && it?.type === "agent_message" && !it.phase) answer = it.text ?? "";
    if (e.type === "item.completed" && it?.type === "web_search") {
      webRequests++;
      calls.push({ seq: calls.length + 1, id: it.id ?? "", tool: "web_search", input: { query: it.query }, output: "", status: "ok", exit_code: null, started_ms: started.get(it.id ?? "") ?? null, ended_ms: t, files: [] });
    }
    if (e.type === "item.completed" && it?.type === "command_execution") {
      const command = it.command ?? "";
      const output = it.aggregated_output ?? "";
      const exit = typeof it.exit_code === "number" ? it.exit_code : null;
      calls.push({
        seq: calls.length + 1,
        id: it.id ?? "",
        tool: "shell",
        input: { command },
        output,
        status: classify(output, exit, command),
        exit_code: exit,
        started_ms: started.get(it.id ?? "") ?? null,
        ended_ms: t,
        files: filesInCommand(command, ws),
      });
    }
    if (e.type === "turn.completed" && e.usage) {
      usage.input += e.usage.input_tokens ?? 0;
      usage.cachedInput += e.usage.cached_input_tokens ?? 0;
      usage.cacheWrite += e.usage.cache_write_input_tokens ?? 0;
      usage.output += e.usage.output_tokens ?? 0;
      usage.reasoning += e.usage.reasoning_output_tokens ?? 0;
    }
  });
  return { answer, usage, turns, webRequests, toolCalls: calls };
}

interface ClaudeContent {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  text?: string;
}
interface ClaudeEvent {
  type?: string;
  subtype?: string;
  model?: string;
  message?: { content?: ClaudeContent[] | string };
  rate_limit_info?: unknown;
  result?: string;
  is_error?: boolean;
  num_turns?: number;
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
    output_tokens?: number;
    output_tokens_details?: { thinking_tokens?: number };
    server_tool_use?: { web_search_requests?: number; web_fetch_requests?: number };
  };
  modelUsage?: Record<string, unknown>;
}

function contentText(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((x) => (typeof x === "object" && x && "text" in x ? String((x as { text: unknown }).text) : JSON.stringify(x))).join("\n");
  return c === undefined ? "" : JSON.stringify(c);
}

/**
 * Workspace files whose lines a Grep in content mode showed: "path:line:text", context lines
 * "path-line-text", or bare "line:text" when the Grep searched one file.
 */
export function grepFiles(output: string, ws: string, searched = ""): string[] {
  const files = new Set<string>();
  const add = (fp: string) => {
    const rel = relative(ws, resolve(ws, fp));
    if (rel && !rel.startsWith("..") && existsSync(resolve(ws, rel)) && statSync(resolve(ws, rel)).isFile()) files.add(rel);
    return files.has(rel);
  };
  for (const line of output.split("\n")) {
    if (/^\d+[:-]/.test(line)) {
      if (searched) add(searched);
      continue;
    }
    const withLine = /^(.+?)[:-]\d+[:-]/.exec(line)?.[1];
    if (withLine && add(withLine)) continue;
    const plain = /^([^:\n]+):/.exec(line)?.[1];
    if (plain) add(plain);
  }
  return [...files];
}

/** Reads a `claude -p --output-format stream-json --verbose` stream. */
export function parseClaudeStream(stream: string, lineTimes: number[], ws: string) {
  const calls = new Map<string, ToolCall>();
  const order: ToolCall[] = [];
  const rateLimits: unknown[] = [];
  let initModel = "";
  let final: ClaudeEvent | undefined;
  stream.split("\n").forEach((line, i) => {
    if (!line.startsWith("{")) return;
    let e: ClaudeEvent;
    try {
      e = JSON.parse(line) as ClaudeEvent;
    } catch {
      return;
    }
    const t = lineTimes[i] ?? null;
    if (e.type === "system" && e.subtype === "init") initModel = e.model ?? "";
    if (e.type === "rate_limit_event") rateLimits.push(e.rate_limit_info);
    if (e.type === "result") final = e;
    const content = Array.isArray(e.message?.content) ? e.message.content : [];
    for (const c of content) {
      if (e.type === "assistant" && c.type === "tool_use") {
        const input = c.input ?? {};
        const fp = typeof input.file_path === "string" ? input.file_path : typeof input.path === "string" ? input.path : "";
        const rel = fp ? relative(ws, resolve(ws, fp)) : "";
        const call: ToolCall = {
          seq: order.length + 1,
          id: c.id ?? "",
          tool: c.name ?? "",
          input,
          output: "",
          status: "ok",
          exit_code: null,
          started_ms: t,
          ended_ms: null,
          files: c.name === "Read" && rel && !rel.startsWith("..") ? [rel] : [],
        };
        calls.set(call.id, call);
        order.push(call);
      }
      if (e.type === "user" && c.type === "tool_result") {
        const call = calls.get(c.tool_use_id ?? "");
        if (!call) continue;
        call.output = contentText(c.content);
        call.ended_ms = t;
        call.status = c.is_error ? (SANDBOX_DENIED.test(call.output) ? "denied" : "error") : "ok";
        if (call.status !== "ok") call.files = [];
        else if (call.tool === "Grep" && (call.input as { output_mode?: string }).output_mode === "content") call.files = grepFiles(call.output, ws, String((call.input as { path?: string }).path ?? ""));
      }
    }
  });
  const u = final?.usage ?? {};
  return {
    answer: final?.result ?? "",
    isError: final ? !!final.is_error : true,
    usage: {
      input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      cachedInput: u.cache_read_input_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      reasoning: u.output_tokens_details?.thinking_tokens ?? 0,
    },
    turns: final?.num_turns ?? 0,
    listPriceUsd: final?.total_cost_usd ?? null,
    webRequests: (u.server_tool_use?.web_search_requests ?? 0) + (u.server_tool_use?.web_fetch_requests ?? 0),
    modelReported: Object.keys(final?.modelUsage ?? {}).join("+") || initModel,
    toolCalls: order,
    rateLimits,
  };
}

function uniqueFiles(calls: ToolCall[]): string[] {
  return [...new Set(calls.flatMap((c) => (c.status === "ok" ? c.files : [])))].sort();
}

async function runCodex(cfg: Config, spec: AgentSpec, ws: string, prompt: string): Promise<AgentRun> {
  const { home, cleanup } = await codexHome(cfg, ws);
  const args = codexArgs(cfg, spec, ws);
  const startedAt = new Date().toISOString();
  const lineTimes: number[] = [];
  let r;
  try {
    r = await run("codex", args, {
      cwd: ws,
      input: prompt,
      env: { ...process.env, CODEX_HOME: home },
      timeoutMs: cfg.harness.timeoutMinutes * 60_000,
      lineTimes,
      interruptible: true,
    });
  } finally {
    cleanup();
  }
  const p = parseCodexStream(r.stdout, lineTimes, realpathSync(ws));
  return {
    cli: "codex",
    cliVersion: await cliVersion("codex"),
    modelRequested: spec.model,
    modelReported: spec.model,
    effort: spec.effort,
    startedAt,
    endedAt: new Date().toISOString(),
    wallMs: r.ms,
    exitCode: r.code,
    timedOut: !!r.timedOut,
    interrupted: !!r.interrupted,
    answer: p.answer,
    stream: r.stdout,
    stderr: r.stderr,
    lineTimes,
    usage: p.usage,
    turns: p.turns,
    listPriceUsd: null,
    webRequests: p.webRequests,
    toolCalls: p.toolCalls,
    filesRead: uniqueFiles(p.toolCalls),
    rateLimits: [],
    command: ["codex", ...args],
  };
}

async function runClaude(cfg: Config, spec: AgentSpec, ws: string, prompt: string): Promise<AgentRun> {
  const args = claudeArgs(cfg, spec);
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const startedAt = new Date().toISOString();
  const lineTimes: number[] = [];
  const r = await run("claude", args, { cwd: ws, input: prompt, env, timeoutMs: cfg.harness.timeoutMinutes * 60_000, lineTimes, interruptible: true });
  const p = parseClaudeStream(r.stdout, lineTimes, realpathSync(ws));
  return {
    cli: "claude",
    cliVersion: await cliVersion("claude"),
    modelRequested: spec.model,
    modelReported: p.modelReported || spec.model,
    effort: spec.effort,
    startedAt,
    endedAt: new Date().toISOString(),
    wallMs: r.ms,
    exitCode: p.isError ? r.code || 1 : r.code,
    timedOut: !!r.timedOut,
    interrupted: !!r.interrupted,
    answer: p.answer,
    stream: r.stdout,
    stderr: r.stderr,
    lineTimes,
    usage: p.usage,
    turns: p.turns,
    listPriceUsd: p.listPriceUsd,
    webRequests: p.webRequests,
    toolCalls: p.toolCalls,
    filesRead: uniqueFiles(p.toolCalls),
    rateLimits: p.rateLimits,
    command: ["claude", ...args],
  };
}

export function runAgent(cfg: Config, spec: AgentSpec, ws: string, prompt: string): Promise<AgentRun> {
  return spec.cli === "codex" ? runCodex(cfg, spec, ws, prompt) : runClaude(cfg, spec, ws, prompt);
}

/**
 * Writes an agent run's raw logs, scrubbed, into <dir>/raw/: the full CLI stream
 * (gzipped), stderr, arrival time of each stream line, and one JSON line per tool call.
 * Returns the bytes written.
 */
export function saveRaw(dir: string, r: AgentRun, ws: string): number {
  const raw = join(dir, "raw");
  mkdirSync(raw, { recursive: true });
  const rel = (s: string) => scrub(s.replaceAll(realpathSync(ws), ".").replaceAll(ws, "."));
  const files: [string, Buffer | string][] = [
    ["stream.jsonl.gz", gzipSync(rel(r.stream))],
    ["stderr.txt", rel(r.stderr)],
    ["line-times.json", JSON.stringify(r.lineTimes) + "\n"],
    ["tool-calls.jsonl", r.toolCalls.map((c) => rel(JSON.stringify(c))).join("\n") + (r.toolCalls.length ? "\n" : "")],
  ];
  let bytes = 0;
  for (const [name, data] of files) {
    writeFileSync(join(raw, name), data);
    bytes += typeof data === "string" ? Buffer.byteLength(data) : data.length;
  }
  return bytes;
}
