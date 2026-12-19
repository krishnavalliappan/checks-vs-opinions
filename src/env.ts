import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeScrubbed } from "./scrub.ts";
import { arch, platform, release, type } from "node:os";
import { join } from "node:path";
import { repoRoot, type Config } from "./config.ts";
import { parseCsv, toCsv } from "./csv.ts";
import { run } from "./sh.ts";

export interface MachineInfo {
  machine: string;
  os: string;
  node_version: string;
  pnpm_version: string;
  harness_version: string;
}

let cached: MachineInfo | undefined;

/** Where the run happened: "mac" or "vps" (override with CVO_MACHINE), OS, Node, pnpm and this harness's version and commit. */
export async function machineInfo(): Promise<MachineInfo> {
  if (cached) return cached;
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string };
  const sha = (await run("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot })).stdout.trim();
  const dirty = (await run("git", ["status", "--porcelain", "--", "src", "prompts", "experiment.config.json"], { cwd: repoRoot })).stdout.trim() ? "-dirty" : "";
  const pnpm = (await run("pnpm", ["--version"], { cwd: repoRoot })).stdout.trim();
  cached = {
    machine: process.env.CVO_MACHINE ?? (platform() === "darwin" ? "mac" : platform() === "linux" ? "vps" : platform()),
    os: `${type()} ${release()} ${arch()}`,
    node_version: process.version,
    pnpm_version: pnpm,
    harness_version: `${pkg.version}+${sha}${dirty}`,
  };
  return cached;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The saved canary result for a CLI, as "PASS <date>" or "FAIL <date>" or "none". */
export function canaryStatus(cfg: Config, cli: string): string {
  const f = join(cfg.resultsDir, "doctor", `canary-${cli}.json`);
  if (!existsSync(f)) return "none";
  const d = JSON.parse(readFileSync(f, "utf8")) as { verdict?: string; date?: string };
  return `${(d.verdict ?? "").split(" ")[0]} ${d.date ?? ""}`.trim();
}

/**
 * Appends one row to a CSV. If the file's header lacks some of the columns, the file is
 * rewritten with the new header and the old rows keep blanks there.
 */
export function appendRow(file: string, row: Record<string, unknown>, columns: string[]): void {
  const old = existsSync(file) ? parseCsv(readFileSync(file, "utf8")) : [];
  const header = existsSync(file) ? (readFileSync(file, "utf8").split("\n")[0] ?? "").split(",") : [];
  const cols = [...columns, ...header.filter((h) => h && !columns.includes(h))];
  writeScrubbed(file, toCsv([...old, row], cols));
}
