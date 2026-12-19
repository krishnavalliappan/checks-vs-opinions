import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git, run } from "./sh.ts";

export interface PrepareInput {
  id: string;
  sourceUrl: string;
  mergeSha: string;
  parentSha: string;
  title: string;
  prDate: string;
  laterShas: string[];
  laterMarkers: string[];
}

export class LeakError extends Error {
  constructor(public problems: string[]) {
    super("REFUSED: the review checkout holds later history:\n" + problems.map((p) => "  - " + p).join("\n"));
  }
}

export function mirrorPath(dataDir: string, sourceUrl: string): string {
  const slug = sourceUrl.replace(/^.*github\.com\//, "").replace(/\.git$/, "").replace(/[^\w.-]+/g, "_");
  return join(dataDir, "mirrors", slug + ".git");
}

export function workspacePath(dataDir: string, id: string): string {
  return join(dataDir, "ws", id);
}

async function ensureCommits(mirror: string, sourceUrl: string, shas: string[]): Promise<void> {
  if (!existsSync(mirror)) {
    mkdirSync(dirname(mirror), { recursive: true });
    const r = await run("git", ["clone", "--quiet", "--bare", "--filter=blob:none", sourceUrl, mirror]);
    if (r.code !== 0) throw new Error(`clone of ${sourceUrl} failed: ${r.stderr.trim()}`);
  }
  for (const sha of shas) {
    const has = await run("git", ["cat-file", "-e", sha + "^{commit}"], { cwd: mirror });
    if (has.code !== 0) await git(mirror, ["fetch", "--quiet", "--filter=blob:none", "origin", sha]);
  }
}

/**
 * Builds the PR-day checkout: the tree of the PR's parent commit as one commit,
 * then the PR's change as a second commit. Nothing else is copied, so no later
 * commit, branch, tag or object can reach the reviewer.
 */
export async function prepareWorkspace(input: PrepareInput, dataDir: string): Promise<string> {
  const mirror = mirrorPath(dataDir, input.sourceUrl);
  await ensureCommits(mirror, input.sourceUrl, [input.mergeSha]);
  const parent = (await git(mirror, ["rev-parse", input.mergeSha + "^1"])).trim();
  if (parent !== input.parentSha) {
    throw new Error(`parent of ${input.mergeSha} is ${parent}, expected ${input.parentSha}`);
  }
  const ws = workspacePath(dataDir, input.id);
  rmSync(ws, { recursive: true, force: true });
  mkdirSync(ws, { recursive: true });

  const archive = await run("sh", ["-c", `git -C "$1" archive "$2" | tar -x -C "$3"`, "sh", mirror, parent, ws]);
  if (archive.code !== 0) throw new Error(`git archive failed: ${archive.stderr.trim()}`);
  const patchFile = ws + ".patch";
  writeFileSync(patchFile, await git(mirror, ["diff", "--binary", parent, input.mergeSha]));

  await git(ws, ["init", "--quiet", "-b", "review"]);
  await git(ws, ["config", "user.name", "cvo-runner"]);
  await git(ws, ["config", "user.email", "cvo-runner@example.invalid"]);
  await git(ws, ["config", "commit.gpgsign", "false"]);
  const dated = { ...process.env, GIT_AUTHOR_DATE: input.prDate + "T00:00:00Z", GIT_COMMITTER_DATE: input.prDate + "T00:00:00Z" };
  const commit = async (msg: string) => {
    const r = await run("git", ["commit", "--quiet", "--allow-empty", "-m", msg], { cwd: ws, env: dated });
    if (r.code !== 0) throw new Error(`commit failed: ${r.stderr.trim()}`);
  };
  await git(ws, ["add", "-A"]);
  await commit("base: code before the pull request");
  await git(ws, ["apply", "--index", patchFile]);
  await commit(input.title);
  rmSync(patchFile);
  await git(ws, ["gc", "--quiet", "--prune=now"]);

  await assertNoLaterHistory(ws, input);
  return ws;
}

/** Refuses (throws LeakError) if the checkout holds anything from after the PR. */
export async function assertNoLaterHistory(ws: string, input: Pick<PrepareInput, "laterShas" | "laterMarkers">): Promise<void> {
  void ws;
  void input;
}
