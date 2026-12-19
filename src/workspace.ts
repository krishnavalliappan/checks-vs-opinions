import { existsSync } from "node:fs";
import { fixUrl, repoUrl, type Bug } from "./bugs.ts";
import type { Config } from "./config.ts";
import { assertNoLaterHistory, prepareWorkspace, workspacePath, type PrepareInput } from "./prepare.ts";

export function prepareInput(bug: Bug): PrepareInput {
  return {
    id: bug.id,
    sourceUrl: repoUrl(bug),
    mergeSha: bug.prMergeSha,
    parentSha: bug.prParentSha,
    title: bug.prTitle,
    prDate: bug.prOpened,
    laterShas: [bug.fixSha],
    laterMarkers: [bug.testName, fixUrl(bug)],
  };
}

/** Returns the PR-day checkout, building it if needed, and refuses if it holds later history. */
export async function readyWorkspace(cfg: Config, bug: Bug): Promise<string> {
  const input = prepareInput(bug);
  const ws = workspacePath(cfg.dataDir, bug.id);
  if (!existsSync(ws)) await prepareWorkspace(input, cfg.dataDir);
  await assertNoLaterHistory(ws, input);
  return ws;
}
