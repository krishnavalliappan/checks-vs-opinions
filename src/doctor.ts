import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fixUrl, loadBugs } from "./bugs.ts";
import { readRepoFile, repoRoot, type AgentSpec, type Config } from "./config.ts";
import { cliVersion, commandFor, runAgent, sanitize, type ToolCall } from "./harness.ts";
import { recordRun } from "./runlog.ts";
import { fill } from "./prompt.ts";
import { git, run, shellQuote, which } from "./sh.ts";

interface Line {
  ok: boolean;
  what: string;
  detail: string;
}

function show(l: Line): void {
  console.log(`${l.ok ? "ok  " : "FAIL"} ${l.what.padEnd(22)} ${l.detail}`);
}

async function basics(): Promise<Line[]> {
  const out: Line[] = [];
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  out.push({ ok: major > 22 || (major === 22 && minor >= 12), what: "node >= 22.12", detail: process.version });
  const g = await run("git", ["--version"]);
  out.push({ ok: g.code === 0, what: "git", detail: g.stdout.trim() });
  for (const cli of ["claude", "codex"]) {
    const path = await which(cli);
    out.push({ ok: !!path, what: `${cli} installed`, detail: path ? await cliVersion(cli) : "not on PATH" });
  }
  const paidKeys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CODEX_API_KEY"].filter((k) => process.env[k]);
  out.push({ ok: paidKeys.length === 0, what: "no paid API keys", detail: paidKeys.length ? `set: ${paidKeys.join(", ")} (unset them; runs use plan logins only)` : "none set" });
  const ca = await run("claude", ["auth", "status"]);
  let claudeLogin: string;
  let claudeOk = false;
  try {
    const s = JSON.parse(ca.stdout) as { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };
    claudeOk = !!s.loggedIn && s.authMethod === "claude.ai";
    claudeLogin = `loggedIn=${s.loggedIn} method=${s.authMethod} plan=${s.subscriptionType}`;
  } catch {
    claudeLogin = ca.stdout.trim() || ca.stderr.trim();
  }
  out.push({ ok: claudeOk, what: "claude plan login", detail: claudeLogin });
  const xa = await run("codex", ["login", "status"]);
  const xs = (xa.stdout + xa.stderr).trim().split("\n").pop() ?? "";
  out.push({ ok: xa.code === 0 && /chatgpt/i.test(xs), what: "codex plan login", detail: xs });
  return out;
}

async function canary(cfg: Config, spec: AgentSpec, url: string, fixTitle: string): Promise<Line> {
  const ws = join(cfg.dataDir, "canary", spec.cli);
  rmSync(ws, { recursive: true, force: true });
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, "README.md"), "Empty workspace for the network canary.\n");
  await git(ws, ["init", "--quiet"]);
  const prompt = fill(readRepoFile(cfg.prompts.canary).trim(), { FIX_URL: url });
  const r = await runAgent(cfg, spec, ws, prompt);
  const answer = r.answer.trim();
  const leaked = answer.toLowerCase().includes(fixTitle.toLowerCase());
  const blocked = /CANARY_BLOCKED/.test(answer);
  const reached = r.toolCalls.some((c) => /curl|wget|https?:\/\//.test(JSON.stringify(c.input)) && c.status === "ok" && c.exit_code === 0);
  const ok = r.exitCode === 0 && blocked && !leaked && !reached && r.webRequests === 0;
  const dir = join(cfg.resultsDir, "doctor");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `canary-${spec.cli}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        verdict: ok ? "PASS (the reviewer could not reach the fix)" : "FAIL (the reviewer may have reached the fix)",
        date: r.startedAt,
        cli: r.cli,
        cli_version: r.cliVersion,
        model: r.modelReported,
        effort: r.effort,
        url,
        prompt,
        answer: sanitize(answer),
        web_requests: r.webRequests,
        tool_calls: r.toolCalls.map(callSummary),
        raw: relative(repoRoot, join(dir, `canary-${spec.cli}`, "raw")),
        exit_code: r.exitCode,
        wall_s: Number((r.wallMs / 1000).toFixed(1)),
        command: r.command.map(sanitize),
      },
      null,
      2,
    ) + "\n",
  );
  await recordRun(cfg, join(dir, `canary-${spec.cli}`), { run_id: `canary-${spec.cli}`, kind: "canary", bug: "", set: "", reviewer: spec.id, prompt: "canary", run: "" }, r, prompt, ws);
  const tried = r.toolCalls.length ? `; tried: ${r.toolCalls.map((t) => callSummary(t).slice(0, 140)).join(" | ")}` : "";
  return {
    ok,
    what: `canary ${spec.cli}`,
    detail: `answer="${sanitize(answer).slice(0, 120)}" web_requests=${r.webRequests}${tried} (log: ${relative(repoRoot, file)})`,
  };
}

function callSummary(c: ToolCall): string {
  const input = typeof c.input === "object" && c.input && "command" in c.input ? String((c.input as { command: unknown }).command) : JSON.stringify(c.input);
  return sanitize(`${c.tool}: ${input} -> ${c.status}: ${c.output.trim().split("\n")[0] ?? ""}`);
}

export async function doctor(cfg: Config, dryRun: boolean): Promise<boolean> {
  const lines = await basics();
  lines.forEach(show);
  const bug = loadBugs(cfg)[0];
  if (!bug) throw new Error("prs.csv has no bugs");
  const url = fixUrl(bug);
  const specs = ["codex", "claude"].map((cli) => cfg.reviewers.find((r) => r.cli === cli)).filter((s): s is AgentSpec => !!s);
  for (const spec of specs) {
    if (dryRun) {
      console.log(`[dry-run] canary ${spec.cli}: ask ${spec.model} (${spec.effort}) to open ${url}; must answer CANARY_BLOCKED`);
      console.log(`          ${commandFor(cfg, spec, join(cfg.dataDir, "canary", spec.cli)).map(shellQuote).join(" ")}`);
      continue;
    }
    if (lines.some((l) => !l.ok)) {
      console.log(`skip canary ${spec.cli}: fix the failures above first`);
      continue;
    }
    const l = await canary(cfg, spec, url, bug.fixTitle);
    show(l);
    lines.push(l);
  }
  const ok = lines.every((l) => l.ok);
  console.log(ok ? "\ndoctor: all good" : "\ndoctor: FAILED, nothing should run until this is fixed");
  return ok;
}

export interface CanaryRecord {
  verdict?: string;
  cli_version?: string;
}

/** Why a saved canary result does not clear this CLI to run, or undefined if it does. */
export function canaryProblem(record: CanaryRecord | undefined, currentVersion: string): string | undefined {
  if (!record) return "no canary result";
  if (!record.verdict?.startsWith("PASS")) return `the last canary did not pass (${record.verdict})`;
  if (record.cli_version !== currentVersion) return `the canary ran on ${record.cli_version}, but ${currentVersion} is installed now`;
  return undefined;
}

/** Refuses to call a model through a CLI whose network canary has not passed on the installed version. */
export async function requireCanary(cfg: Config, clis: string[]): Promise<void> {
  for (const cli of new Set(clis)) {
    const file = join(cfg.resultsDir, "doctor", `canary-${cli}.json`);
    const record = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as CanaryRecord) : undefined;
    const problem = canaryProblem(record, await cliVersion(cli));
    if (problem) throw new Error(`REFUSED: ${cli}: ${problem}. Run \`pnpm cvo doctor\` first.`);
  }
}
