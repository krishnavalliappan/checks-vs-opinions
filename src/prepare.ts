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

export async function ensureCommits(mirror: string, sourceUrl: string, shas: string[]): Promise<void> {
  if (!existsSync(mirror)) {
    mkdirSync(dirname(mirror), { recursive: true });
    await git(dirname(mirror), ["init", "--quiet", "--bare", mirror]);
  }
  for (const sha of shas) {
    const has = await run("git", ["cat-file", "-e", sha + "^{commit}"], { cwd: mirror });
    if (has.code === 0) continue;
    const url = /^[a-z]+:\/\//.test(sourceUrl) ? sourceUrl : "file://" + sourceUrl;
    await git(mirror, ["fetch", "--quiet", "--depth=2", url, sha]);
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

/**
 * Refuses (throws LeakError) if the checkout holds anything from after the PR:
 * a later commit object (reachable or not), any ref or remote besides the review branch, more than
 * the two PR-day commits, a commit dated after the PR day, or a later marker
 * (such as the fix's regression test name) anywhere in the files.
 */
export async function assertNoLaterHistory(
  ws: string,
  input: Pick<PrepareInput, "laterShas" | "laterMarkers"> & Partial<Pick<PrepareInput, "prDate">>,
): Promise<void> {
  const problems: string[] = [];
  for (const sha of input.laterShas) {
    const r = await run("git", ["cat-file", "-e", sha], { cwd: ws });
    if (r.code === 0) problems.push(`later commit ${sha.slice(0, 12)} is in the object store`);
  }
  const refs = (await git(ws, ["for-each-ref", "--format=%(refname)"])).split("\n").filter(Boolean);
  for (const ref of refs) if (ref !== "refs/heads/review") problems.push(`extra ref ${ref}`);
  if (existsSync(join(ws, ".git", "FETCH_HEAD"))) problems.push("FETCH_HEAD exists (something was fetched)");
  const remotes = (await git(ws, ["remote"])).trim();
  if (remotes) problems.push(`remote configured: ${remotes.split("\n").join(", ")}`);
  const objects = await git(ws, ["cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectname)"]);
  const commits = objects.split("\n").filter((l) => l.startsWith("commit ")).map((l) => l.slice(7));
  if (commits.length !== 2) problems.push(`expected 2 commit objects, found ${commits.length} (reachable or not)`);
  if (input.prDate) {
    const limit = Date.parse(input.prDate + "T23:59:59Z");
    const dates = commits.length ? (await git(ws, ["show", "-s", "--format=%H %cI", ...commits])).trim().split("\n").filter(Boolean) : [];
    for (const line of dates) {
      const [sha, date] = line.split(" ");
      if (date && Date.parse(date) > limit) problems.push(`commit ${sha?.slice(0, 12)} is dated ${date}, after the PR day`);
    }
  }
  for (const marker of input.laterMarkers) {
    const r = await run("git", ["grep", "-l", "--untracked", "-F", "-e", marker], { cwd: ws });
    if (r.code === 0) problems.push(`later marker "${marker}" found in: ${r.stdout.trim().split("\n").join(", ")}`);
  }
  if (problems.length) throw new LeakError(problems);
}
