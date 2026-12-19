import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Bug } from "./bugs.ts";
import { readRepoFile, repoRoot, type Config } from "./config.ts";
import { git } from "./sh.ts";

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([A-Z_]+)\}/g, (m, k: string) => values[k] ?? m);
}

export function prDayHeader(cfg: Config, bug: Bug): string {
  return fill(readRepoFile(cfg.prompts.header).trim(), { PR_DATE: bug.prOpened, REPO: bug.repo, PR: String(bug.pr) });
}

export function prDescription(bug: Bug): string {
  const f = join(repoRoot, "bugs", bug.id, "pr-description.md");
  return existsSync(f) ? readFileSync(f, "utf8").trim() : "(no description)";
}

export async function reviewPrompt(cfg: Config, bug: Bug, ws: string, variant: string): Promise<string> {
  if (!(variant in cfg.prompts)) throw new Error(`unknown prompt "${variant}"`);
  const task = readRepoFile(cfg.prompts[variant as keyof Config["prompts"]]).trim();
  const diff = await git(ws, ["diff", "HEAD~1", "HEAD"]);
  return fill(readRepoFile(cfg.prompts.wrapper), {
    HEADER: prDayHeader(cfg, bug),
    PR_TITLE: bug.prTitle,
    PR_BODY: prDescription(bug),
    DIFF: diff.trimEnd(),
    TASK: task,
  });
}
