import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertNoLaterHistory, LeakError, prepareWorkspace, type PrepareInput } from "../src/prepare.ts";
import { git, run } from "../src/sh.ts";

// A tiny made-up upstream: base -> the PR (merged) -> a later fix that adds a regression test.
let root: string;
let upstream: string;
let input: PrepareInput;

async function commitAll(dir: string, msg: string): Promise<string> {
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "--quiet", "-m", msg]);
  return (await git(dir, ["rev-parse", "HEAD"])).trim();
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "cvo-leak-"));
  upstream = join(root, "upstream");
  await git(root, ["init", "--quiet", "-b", "main", upstream]);
  await git(upstream, ["config", "user.name", "fixture"]);
  await git(upstream, ["config", "user.email", "fixture@example.invalid"]);
  writeFileSync(join(upstream, "score.ts"), "export const score = (a: number) => a;\n");
  const base = await commitAll(upstream, "base");
  writeFileSync(join(upstream, "score.ts"), "export const score = (a: number) => a * 2;\n");
  const merge = await commitAll(upstream, "feat: double the score");
  writeFileSync(join(upstream, "score.ts"), "export const score = (a: number) => a * 2 + 0;\n");
  writeFileSync(join(upstream, "score.spec.ts"), "it('keeps the score after a restart', () => {});\n");
  const fix = await commitAll(upstream, "fix: keep the score after a restart");
  input = {
    id: "fixture-1",
    sourceUrl: upstream,
    mergeSha: merge,
    parentSha: base,
    title: "feat: double the score",
    prDate: "2026-07-02",
    laterShas: [fix],
    laterMarkers: ["keeps the score after a restart"],
  };
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("PR-day checkout", () => {
  it("holds the code before the PR plus the PR's change, and nothing later", async () => {
    const ws = await prepareWorkspace(input, join(root, "data"));
    expect((await git(ws, ["rev-list", "--all"])).trim().split("\n")).toHaveLength(2);
    expect(await git(ws, ["show", "HEAD:score.ts"])).toContain("a * 2;");
    expect(await git(ws, ["show", "HEAD~1:score.ts"])).toContain("=> a;");
    await expect(assertNoLaterHistory(ws, input)).resolves.toBeUndefined();
  });

  it("refuses when a later commit is fetched into the checkout", async () => {
    const ws = await prepareWorkspace(input, join(root, "data"));
    await git(ws, ["fetch", "--quiet", upstream, "main"]);
    await expect(assertNoLaterHistory(ws, input)).rejects.toThrow(LeakError);
  });

  it("refuses a plain clone that keeps the project's history", async () => {
    const ws = join(root, "naive-clone");
    await run("git", ["clone", "--quiet", upstream, ws]);
    await git(ws, ["checkout", "--quiet", input.mergeSha]);
    await expect(assertNoLaterHistory(ws, input)).rejects.toThrow(/later/);
  });

  it("refuses an unknown later commit that is only reachable from the reflog", async () => {
    const ws = await prepareWorkspace(input, join(root, "data"));
    writeFileSync(join(ws, "later.ts"), "export const later = true;\n");
    await git(ws, ["add", "-A"]);
    await run("git", ["commit", "--quiet", "-m", "a later change"], { cwd: ws, env: { ...process.env, GIT_AUTHOR_DATE: "2026-07-02T00:00:00Z", GIT_COMMITTER_DATE: "2026-07-02T00:00:00Z" } });
    await git(ws, ["reset", "--quiet", "--hard", "HEAD~1"]);
    await expect(assertNoLaterHistory(ws, input)).rejects.toThrow(LeakError);
  });

  it("refuses when the fix's regression test is in the files", async () => {
    const ws = await prepareWorkspace(input, join(root, "data"));
    writeFileSync(join(ws, "notes.md"), "keeps the score after a restart\n");
    await expect(assertNoLaterHistory(ws, input)).rejects.toThrow(LeakError);
  });
});
