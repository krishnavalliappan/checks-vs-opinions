import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type Cli = "codex" | "claude";

export interface AgentSpec {
  id: string;
  cli: Cli;
  model: string;
  effort: string;
}

export interface RepoCheck {
  install: string;
  build?: string;
  test: string;
}

export interface Config {
  cutoffDate: string;
  bugsFile: string;
  dataDir: string;
  resultsDir: string;
  prompts: Record<"header" | "wrapper" | "plain" | "filter" | "canary" | "tagger", string>;
  reviewers: AgentSpec[];
  promptVariants: string[];
  runs: { perBug: number; varianceRuns: number; varianceSubsetPerBucket: number };
  taggers: AgentSpec[];
  tiebreaker: { id: string; via: string; provider: string; model: string; thoughtLevel: string };
  shuffleSeed: number;
  harness: {
    useHeavy: boolean;
    timeoutMinutes: number;
    codexDisabledFeatures: string[];
    claudeTools: string;
    claudeDisallowedTools: string;
  };
  check: { repeats: number; repos: Record<string, RepoCheck> };
}

export const repoRoot = resolve(import.meta.dirname, "..");

export function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p;
}

export function loadConfig(path = join(repoRoot, "experiment.config.json")): Config {
  const cfg = JSON.parse(readFileSync(path, "utf8")) as Config;
  cfg.dataDir = resolve(expandHome(process.env.CVO_DATA_DIR ?? cfg.dataDir));
  cfg.resultsDir = resolve(repoRoot, cfg.resultsDir);
  return cfg;
}

export function readRepoFile(rel: string): string {
  return readFileSync(join(repoRoot, rel), "utf8");
}
