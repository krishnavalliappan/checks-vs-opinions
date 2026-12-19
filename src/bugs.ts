import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot, type Config } from "./config.ts";
import { parseCsv } from "./csv.ts";

export interface Bug {
  id: string;
  set: string;
  repo: string;
  pr: number;
  prTitle: string;
  prOpened: string;
  prMergeSha: string;
  prParentSha: string;
  fixPr: number;
  fixTitle: string;
  fixMerged: string;
  fixSha: string;
  testFile: string;
  testName: string;
  bucket: string;
  visibleInDiff: string;
  knownBug: string;
}

export function loadBugs(cfg: Config): Bug[] {
  return parseCsv(readFileSync(join(repoRoot, cfg.bugsFile), "utf8")).map((r) => ({
    id: r.id ?? "",
    set: r.set ?? "",
    repo: r.repo ?? "",
    pr: Number(r.pr),
    prTitle: r.pr_title ?? "",
    prOpened: r.pr_opened ?? "",
    prMergeSha: r.pr_merge_sha ?? "",
    prParentSha: r.pr_parent_sha ?? "",
    fixPr: Number(r.fix_pr),
    fixTitle: r.fix_title ?? "",
    fixMerged: r.fix_merged ?? "",
    fixSha: r.fix_sha ?? "",
    testFile: r.test_file ?? "",
    testName: r.test_name ?? "",
    bucket: r.bucket ?? "",
    visibleInDiff: r.visible_in_diff ?? "",
    knownBug: r.known_bug ?? "",
  }));
}

export function findBug(cfg: Config, id: string): Bug {
  const bug = loadBugs(cfg).find((b) => b.id === id);
  if (!bug) throw new Error(`unknown bug "${id}" (see ${cfg.bugsFile})`);
  return bug;
}

export function repoUrl(bug: Bug): string {
  return `https://github.com/${bug.repo}.git`;
}

export function fixUrl(bug: Bug): string {
  return `https://github.com/${bug.repo}/pull/${bug.fixPr}`;
}

export function resultsDirFor(cfg: Config, bug: Bug): string {
  return join(cfg.resultsDir, bug.set, bug.id);
}
