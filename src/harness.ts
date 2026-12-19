import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentSpec, Config } from "./config.ts";
import { run, which } from "./sh.ts";

export interface AgentRun {
  cli: string;
  cliVersion: string;
  modelRequested: string;
  modelReported: string;
  effort: string;
  startedAt: string;
  wallMs: number;
  exitCode: number;
  answer: string;
  transcript: string;
  usage: { input: number; cachedInput: number; output: number; reasoning: number };
  listPriceUsd: number | null;
  webRequests: number;
  toolCalls: string[];
  command: string[];
}

export async function cliVersion(cli: string): Promise<string> {
  const r = await run(cli, ["--version"]);
  return r.stdout.trim().split("\n").pop() ?? "";
}

/** Replaces the home folder and any e-mail address, so saved transcripts hold no personal data. */
export function sanitize(text: string): string {
  return text
    .replaceAll(homedir(), "~")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, (m) => (m.endsWith("example.invalid") ? m : "<email>"));
}

async function codexInstallDir(): Promise<string> {
  const bin = await which("codex");
  if (!bin) throw new Error("codex is not on PATH");
  let dir = dirname(realpathSync(bin));
  while (dir !== dirname(dir) && !existsSync(join(dir, "package.json"))) dir = dirname(dir);
  return dir;
}

/**
 * A separate CODEX_HOME so no personal instructions or MCP servers load. It holds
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
  writeFileSync(
    join(home, "config.toml"),
    [
      'approval_policy = "never"',
      'web_search = "disabled"',
      'default_permissions = "cvo-review"',
      "",
      "[permissions.cvo-review.filesystem]",
      '":minimal" = "read"',
      `${q(realpathSync(ws))} = "read"`,
      `${q(install)} = "read"`,
      "",
    ].join("\n"),
  );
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
    "json",
  ];
}

export function commandFor(cfg: Config, spec: AgentSpec, ws: string): string[] {
  return spec.cli === "codex" ? ["codex", ...codexArgs(cfg, spec, ws)] : ["claude", ...claudeArgs(cfg, spec)];
}

interface CodexEvent {
  type?: string;
  item?: { type?: string; text?: string; command?: string; aggregated_output?: string };
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number; reasoning_output_tokens?: number };
}

async function runCodex(cfg: Config, spec: AgentSpec, ws: string, prompt: string): Promise<AgentRun> {
  const { home, cleanup } = await codexHome(cfg, ws);
  const args = codexArgs(cfg, spec, ws);
  const startedAt = new Date().toISOString();
  let r;
  try {
    r = await run("codex", args, {
      cwd: ws,
      input: prompt,
      env: { ...process.env, CODEX_HOME: home },
      timeoutMs: cfg.harness.timeoutMinutes * 60_000,
    });
  } finally {
    cleanup();
  }
  const usage = { input: 0, cachedInput: 0, output: 0, reasoning: 0 };
  let answer = "";
  let webRequests = 0;
  const toolCalls: string[] = [];
  for (const line of r.stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let e: CodexEvent;
    try {
      e = JSON.parse(line) as CodexEvent;
    } catch {
      continue;
    }
    if (e.type === "item.completed" && e.item?.type === "agent_message") answer = e.item.text ?? "";
    if (e.type === "item.completed" && e.item?.type === "command_execution") toolCalls.push(`shell: ${e.item.command ?? ""} -> ${(e.item.aggregated_output ?? "").trim().split("\n")[0] ?? ""}`);
    if (e.type === "item.completed" && e.item?.type === "web_search") webRequests++;
    if (e.type === "turn.completed" && e.usage) {
      usage.input += e.usage.input_tokens ?? 0;
      usage.cachedInput += e.usage.cached_input_tokens ?? 0;
      usage.output += e.usage.output_tokens ?? 0;
      usage.reasoning += e.usage.reasoning_output_tokens ?? 0;
    }
  }
  return {
    cli: "codex",
    cliVersion: await cliVersion("codex"),
    modelRequested: spec.model,
    modelReported: spec.model,
    effort: spec.effort,
    startedAt,
    wallMs: r.ms,
    exitCode: r.code,
    answer,
    transcript: r.stdout,
    usage,
    listPriceUsd: null,
    webRequests,
    toolCalls,
    command: ["codex", ...args],
  };
}

interface ClaudeResult {
  result?: string;
  session_id?: string;
  is_error?: boolean;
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
  permission_denials?: { tool_name?: string; tool_input?: unknown }[];
}

function findClaudeSession(sessionId: string): string | undefined {
  const projects = join(homedir(), ".claude", "projects");
  if (!existsSync(projects)) return undefined;
  for (const dir of readdirSync(projects)) {
    const f = join(projects, dir, sessionId + ".jsonl");
    if (existsSync(f)) return f;
  }
  return undefined;
}

async function runClaude(cfg: Config, spec: AgentSpec, ws: string, prompt: string): Promise<AgentRun> {
  const args = claudeArgs(cfg, spec);
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const startedAt = new Date().toISOString();
  const r = await run("claude", args, { cwd: ws, input: prompt, env, timeoutMs: cfg.harness.timeoutMinutes * 60_000 });
  let d: ClaudeResult;
  try {
    d = JSON.parse(r.stdout) as ClaudeResult;
  } catch {
    d = { result: r.stdout + r.stderr, is_error: true };
  }
  const session = d.session_id ? findClaudeSession(d.session_id) : undefined;
  const transcript = session ? readFileSync(session, "utf8") : "";
  const toolCalls: string[] = [];
  for (const line of transcript.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const e = JSON.parse(line) as { message?: { content?: { type?: string; name?: string; input?: unknown }[] } };
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (c.type === "tool_use") toolCalls.push(`${c.name}: ${JSON.stringify(c.input).slice(0, 200)}`);
      }
    } catch {
      continue;
    }
  }
  const u = d.usage ?? {};
  return {
    cli: "claude",
    cliVersion: await cliVersion("claude"),
    modelRequested: spec.model,
    modelReported: Object.keys(d.modelUsage ?? {}).join("+") || spec.model,
    effort: spec.effort,
    startedAt,
    wallMs: r.ms,
    exitCode: d.is_error ? 1 : r.code,
    answer: d.result ?? "",
    transcript: transcript + JSON.stringify({ type: "cvo.final_result", ...d }) + "\n",
    usage: {
      input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      cachedInput: u.cache_read_input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      reasoning: u.output_tokens_details?.thinking_tokens ?? 0,
    },
    listPriceUsd: d.total_cost_usd ?? null,
    webRequests: (u.server_tool_use?.web_search_requests ?? 0) + (u.server_tool_use?.web_fetch_requests ?? 0),
    toolCalls,
    command: ["claude", ...args],
  };
}

export function runAgent(cfg: Config, spec: AgentSpec, ws: string, prompt: string): Promise<AgentRun> {
  return spec.cli === "codex" ? runCodex(cfg, spec, ws, prompt) : runClaude(cfg, spec, ws, prompt);
}
