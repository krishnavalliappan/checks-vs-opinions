import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resultsDirFor, type Bug } from "./bugs.ts";
import { repoRoot, type Config } from "./config.ts";
import { parseCsv, toCsv } from "./csv.ts";
import { existsSync } from "node:fs";
import { changedLines, diffPosition, locations, segments, severity } from "./findings.ts";
import { git } from "./sh.ts";
import { readyWorkspace } from "./workspace.ts";

export const FINDING_COLUMNS = [
  "run_id",
  "reviewer",
  "prompt",
  "run",
  "seq",
  "item",
  "numbered",
  "severity",
  "file",
  "line_start",
  "line_end",
  "locations",
  "diff_position",
  "chars",
  "text",
];

/** Writes results/<set>/<bug>/findings.csv: one row per part of every review answer (numbered findings and unnumbered notes). */
export async function writeFindingsTable(cfg: Config, bug: Bug): Promise<number> {
  const runsFile = join(cfg.resultsDir, "runs.csv");
  const runs = existsSync(runsFile) ? parseCsv(readFileSync(runsFile, "utf8")).filter((r) => r.bug === bug.id && (r.kind ?? "review") === "review") : [];
  const ws = await readyWorkspace(cfg, bug);
  const changed = changedLines(await git(ws, ["diff", "-U0", "HEAD~1", "HEAD"]));
  const rows: Record<string, unknown>[] = [];
  for (const r of runs) {
    const answer = readFileSync(join(repoRoot, r.dir ?? "", "answer.md"), "utf8");
    segments(answer).forEach((s, i) => {
      const locs = locations(s.text);
      const first = locs[0];
      rows.push({
        run_id: r.run_id,
        reviewer: r.reviewer,
        prompt: r.prompt,
        run: r.run,
        seq: i + 1,
        item: s.n ?? "",
        numbered: s.numbered,
        severity: severity(s.text),
        file: first?.file ?? "",
        line_start: first?.lineStart ?? "",
        line_end: first?.lineEnd ?? "",
        locations: locs.map((l) => `${l.file}${l.lineStart ? ":" + l.lineStart : ""}${l.lineEnd && l.lineEnd !== l.lineStart ? "-" + l.lineEnd : ""}`).join(" "),
        diff_position: diffPosition(locs, changed),
        chars: s.text.length,
        text: s.text,
      });
    });
  }
  writeFileSync(join(resultsDirFor(cfg, bug), "findings.csv"), toCsv(rows, FINDING_COLUMNS));
  return rows.length;
}
