import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { repoUrl, resultsDirFor, type Bug } from "./bugs.ts";
import { repoRoot, type Config } from "./config.ts";
import { toCsv } from "./csv.ts";
import { ensureCommits } from "./prepare.ts";
import { sanitize } from "./harness.ts";
import { writeScrubbed } from "./scrub.ts";
import { git, run, shellQuote } from "./sh.ts";
import { fill } from "./prompt.ts";

export interface CheckRun {
  phase: "buggy" | "fixed";
  sha: string;
  attempt: number;
  status: "passed" | "failed" | "not-run";
  exit_code: number;
  started_at: string;
  ended_at: string;
  wall_s: number;
  failure: string;
  stdout: string;
  stderr: string;
}

interface VitestJson {
  testResults?: { assertionResults?: { title?: string; fullName?: string; status?: string; failureMessages?: string[] }[] }[];
}

export function testStatus(json: VitestJson, testName: string): { status: CheckRun["status"]; failure: string } {
  for (const file of json.testResults ?? []) {
    for (const a of file.assertionResults ?? []) {
      if (a.title === testName || a.fullName?.endsWith(testName)) {
        const status = a.status === "passed" ? "passed" : a.status === "failed" ? "failed" : "not-run";
        return { status, failure: (a.failureMessages ?? []).join("\n").split("\n").slice(0, 6).join("\n") };
      }
    }
  }
  return { status: "not-run", failure: "test not found in the JSON report" };
}

/**
 * The environment for the checked project: drops what our own pnpm injected (its PATH
 * entries and npm_/pnpm_ variables), so the project's pinned package manager runs.
 */
export function projectEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!/^(npm_|pnpm_)/i.test(k)) env[k] = v;
  env.PATH = (base.PATH ?? "")
    .split(":")
    .filter((p) => p && !p.startsWith(repoRoot) && !/[/\\]\.tools[/\\]pnpm[/\\]/.test(p))
    .join(":");
  env.CI = "true";
  env.FORCE_COLOR = "0";
  return env;
}

export async function check(cfg: Config, bug: Bug, dryRun: boolean): Promise<boolean> {
  const spec = cfg.check.repos[bug.repo];
  if (!spec) throw new Error(`no check commands for ${bug.repo} in experiment.config.json`);
  const dir = join(cfg.dataDir, "check", bug.id);
  const out = join(cfg.dataDir, "check", bug.id + "-out");
  const testCmd = (jsonOut: string) =>
    fill(spec.test, { TEST_FILE: shellQuote(bug.testFile), TEST_NAME: shellQuote(bug.testName), JSON_OUT: shellQuote(jsonOut) });
  const env = projectEnv();

  if (dryRun) {
    console.log(`[dry-run] check ${bug.id} in ${dir}`);
    console.log(`  fetch ${repoUrl(bug)} ${bug.fixSha} (depth 2)`);
    console.log(`  buggy: checkout ${bug.fixSha.slice(0, 12)}^ + only ${bug.testFile} from the fix; ${spec.install}${spec.build ? "; " + spec.build : ""}`);
    for (let i = 1; i <= cfg.check.repeats; i++) console.log(`    ${testCmd(`buggy-${i}.json`)}   (must FAIL)`);
    console.log(`  fixed: checkout ${bug.fixSha.slice(0, 12)}; reinstall only if the lockfile changed${spec.build ? "; " + spec.build : ""}`);
    for (let i = 1; i <= cfg.check.repeats; i++) console.log(`    ${testCmd(`fixed-${i}.json`)}   (must PASS)`);
    return true;
  }

  if (!existsSync(join(dir, ".git"))) {
    mkdirSync(dir, { recursive: true });
    await git(dir, ["init", "--quiet"]);
  }
  await ensureCommits(join(dir, ".git"), repoUrl(bug), [bug.fixSha]);
  const buggySha = (await git(dir, ["rev-parse", bug.fixSha + "^1"])).trim();
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const resDir = resultsDirFor(cfg, bug);
  const rawDir = join(resDir, "check", "raw");
  rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });
  const steps: { step: string; command: string; exit_code: number; started_at: string; ended_at: string; wall_s: number; stdout: string; stderr: string }[] = [];
  const clean = (t: string) => sanitize(t.replaceAll(dir, ".").replaceAll(out, "<out>"));
  /** Runs one shell step and keeps its full stdout and stderr in check/raw/<name>.stdout.txt / .stderr.txt. */
  const sh = async (cmd: string, name: string) => {
    console.log(`  $ ${cmd}`);
    const started_at = new Date().toISOString();
    const r = await run("sh", ["-c", cmd], { cwd: dir, env, timeoutMs: 30 * 60_000 });
    const stdout = join(rawDir, `${name}.stdout.txt`);
    const stderr = join(rawDir, `${name}.stderr.txt`);
    writeFileSync(stdout, clean(r.stdout));
    writeFileSync(stderr, clean(r.stderr));
    const rec = { step: name, command: clean(cmd), exit_code: r.code, started_at, ended_at: new Date().toISOString(), wall_s: Number((r.ms / 1000).toFixed(1)), stdout: relative(resDir, stdout), stderr: relative(resDir, stderr) };
    steps.push(rec);
    return { ...r, rec };
  };
  const install = async (phase: string) => {
    const lock = createHash("sha256").update(readFileSync(join(dir, "pnpm-lock.yaml"))).digest("hex");
    const marker = join(dir, "node_modules", ".cvo-lock-sha");
    if (existsSync(marker) && readFileSync(marker, "utf8") === lock) {
      console.log("  (dependencies already installed for this lockfile)");
      return;
    }
    const r = await sh(spec.install, `${phase}-install`);
    if (r.code !== 0) throw new Error(`install failed:\n${(r.stdout + r.stderr).slice(-2000)}`);
    writeFileSync(marker, lock);
  };

  const runs: CheckRun[] = [];
  const phases: { phase: CheckRun["phase"]; sha: string }[] = [
    { phase: "buggy", sha: buggySha },
    { phase: "fixed", sha: bug.fixSha },
  ];
  for (const { phase, sha } of phases) {
    console.log(`${phase}: ${sha.slice(0, 12)}`);
    await git(dir, ["checkout", "--quiet", "--force", "--detach", sha]);
    if (phase === "buggy") await git(dir, ["checkout", bug.fixSha, "--", bug.testFile]);
    await install(phase);
    if (spec.build) {
      const b = await sh(spec.build, `${phase}-build`);
      if (b.code !== 0) throw new Error(`build failed:\n${(b.stdout + b.stderr).slice(-2000)}`);
    }
    for (let attempt = 1; attempt <= cfg.check.repeats; attempt++) {
      const jsonOut = join(out, `${phase}-${attempt}.json`);
      const r = await sh(testCmd(jsonOut), `${phase}-${attempt}`);
      let res: { status: CheckRun["status"]; failure: string } = { status: "not-run", failure: (r.stdout + r.stderr).slice(-1500) };
      if (existsSync(jsonOut)) res = testStatus(JSON.parse(readFileSync(jsonOut, "utf8")) as VitestJson, bug.testName);
      if (existsSync(jsonOut)) writeFileSync(join(rawDir, `${phase}-${attempt}.vitest.json`), clean(readFileSync(jsonOut, "utf8")));
      runs.push({
        phase,
        sha,
        attempt,
        status: res.status,
        exit_code: r.code,
        started_at: r.rec.started_at,
        ended_at: r.rec.ended_at,
        wall_s: r.rec.wall_s,
        failure: clean(res.failure),
        stdout: r.rec.stdout,
        stderr: r.rec.stderr,
      });
      console.log(`    -> ${res.status.toUpperCase()} (${(r.ms / 1000).toFixed(1)}s)`);
    }
  }
  await git(dir, ["checkout", "--quiet", "--force", "--detach", bug.fixSha]);

  const buggyFails = runs.filter((r) => r.phase === "buggy" && r.status === "failed").length;
  const fixedPasses = runs.filter((r) => r.phase === "fixed" && r.status === "passed").length;
  const ok = buggyFails === cfg.check.repeats && fixedPasses === cfg.check.repeats;
  const node = process.version;
  const pnpm = (await run("pnpm", ["--version"], { cwd: dir, env })).stdout.trim();
  const summary = {
    bug: bug.id,
    test_file: bug.testFile,
    test_name: bug.testName,
    buggy_sha: buggySha,
    fixed_sha: bug.fixSha,
    buggy_failed: `${buggyFails}/${cfg.check.repeats}`,
    fixed_passed: `${fixedPasses}/${cfg.check.repeats}`,
    verdict: ok ? "PASS: fails on buggy code every time, passes on fixed code every time" : "FAIL: the check is not stable",
    date: new Date().toISOString(),
    node,
    pnpm,
    install: spec.install,
    build: spec.build ?? "",
    test: spec.test,
    runs,
    steps,
  };
  writeScrubbed(join(resDir, "check.json"), JSON.stringify(summary, null, 2) + "\n");
  writeScrubbed(join(resDir, "check.csv"), toCsv(runs.map((r) => ({ ...r, bug: bug.id })), ["bug", "phase", "sha", "attempt", "status", "exit_code", "started_at", "ended_at", "wall_s", "stdout", "stderr"]));
  console.log(`\ncheck ${bug.id}: buggy failed ${summary.buggy_failed}, fixed passed ${summary.fixed_passed} -> ${summary.verdict}`);
  console.log(`saved ${relative(repoRoot, join(resDir, "check.json"))}`);
  return ok;
}
