import { parseArgs } from "node:util";
import { findBug, loadBugs, type Bug } from "./bugs.ts";
import { check } from "./check.ts";
import { loadConfig, type Config } from "./config.ts";
import { doctor } from "./doctor.ts";
import { prepareWorkspace, workspacePath } from "./prepare.ts";
import { review } from "./review.ts";
import { confirm, tag } from "./tag.ts";
import { writeFindingsTable } from "./findings-table.ts";
import { charts } from "./charts.ts";
import { oneBug } from "./one-bug.ts";
import { prepareInput } from "./workspace.ts";

const HELP = `pnpm cvo <step> [bug] [options]

Steps:
  doctor               Check Node, git, the CLIs and their plan logins, then run the network canary
  prepare <bug>        Build the PR-day checkout (code before the PR + the PR's change, no later history)
  review <bug>         Run reviews through the native CLIs (read-only, no network)
      --model <id|all>   reviewer id from experiment.config.json (default: all)
      --prompt <name|all> plain, filter or all (default: all)
      --run <n>          run number (default: 1)
      --force            redo a run that is already in results/runs.csv
  check <bug>          Run the maintainers' test 3x on buggy code (must fail) and 3x on fixed code (must pass)
  tag <bug>            Blind, shuffled tagging by the two AI taggers, one review run at a time
      --run <n>          which review run to tag (default: 1)
      --tiebreak <file>  merge the tie-breaker's JSON answer for disputed findings
      --tiebreak-raw <file>  keep the tie-breaker's raw thread (JSON) in its raw/ folder
  confirm <bug>        Record the owner's confirmation of tags (owner_confirmed=yes + time)
      --run <n>          review run (default: 1)
      --ids <F01,F02>    only these findings (default: every tag in the run)
      --at <ISO time>    when the owner confirmed (default: now)
  findings <bug>       Rebuild findings.csv: every part of every review answer, with file, line and diff position
  charts               Draw chart C1 from the data and check it matches
  one-bug              Replay the S2 example: its test at the test commit (must FAIL), then at the fix commit (must PASS); draws C4

  --dry-run            Show what would run, without calling a model or running tests
  bug "all"            every bug in prs.csv
`;

function bugsFor(cfg: Config, id: string | undefined): Bug[] {
  if (!id) throw new Error("this step needs a bug id (see prs.csv) or 'all'");
  return id === "all" ? loadBugs(cfg) : [findBug(cfg, id)];
}

function pick<T extends { id: string }>(all: T[], want: string | undefined, kind: string): T[] {
  if (!want || want === "all") return all;
  const hit = all.filter((x) => x.id === want);
  if (!hit.length) throw new Error(`unknown ${kind} "${want}"; choose one of: ${all.map((x) => x.id).join(", ")}`);
  return hit;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      model: { type: "string" },
      prompt: { type: "string" },
      run: { type: "string", default: "1" },
      force: { type: "boolean", default: false },
      tiebreak: { type: "string" },
      "tiebreak-raw": { type: "string" },
      ids: { type: "string" },
      at: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [step, bugId] = positionals;
  if (!step || values.help) {
    console.log(HELP);
    return step ? 0 : 1;
  }
  const cfg = loadConfig();
  const dryRun = values["dry-run"];
  switch (step) {
    case "doctor":
      return (await doctor(cfg, dryRun)) ? 0 : 1;
    case "prepare":
      for (const bug of bugsFor(cfg, bugId)) {
        if (dryRun) {
          console.log(`[dry-run] prepare ${bug.id}: ${bug.repo} parent ${bug.prParentSha.slice(0, 12)} + PR #${bug.pr} (${bug.prMergeSha.slice(0, 12)}) -> ${workspacePath(cfg.dataDir, bug.id)}`);
          continue;
        }
        const ws = await prepareWorkspace(prepareInput(bug), cfg.dataDir);
        console.log(`prepared ${bug.id} at ${ws}: 2 commits, no later history (checked)`);
      }
      return 0;
    case "review": {
      const run = Number(values.run);
      if (!Number.isInteger(run) || run < 1) throw new Error("--run must be a whole number >= 1");
      for (const bug of bugsFor(cfg, bugId)) {
        await review(cfg, bug, {
          reviewers: pick(cfg.reviewers, values.model, "reviewer"),
          prompts: values.prompt && values.prompt !== "all" ? [values.prompt] : cfg.promptVariants,
          run,
          dryRun,
          force: values.force,
        });
      }
      return 0;
    }
    case "check": {
      let ok = true;
      for (const bug of bugsFor(cfg, bugId)) ok = (await check(cfg, bug, dryRun)) && ok;
      return ok ? 0 : 1;
    }
    case "tag":
      for (const bug of bugsFor(cfg, bugId)) await tag(cfg, bug, { dryRun, run: Number(values.run), tiebreak: values.tiebreak, tiebreakRaw: values["tiebreak-raw"] });
      return 0;
    case "confirm":
      for (const bug of bugsFor(cfg, bugId)) confirm(cfg, bug, { run: Number(values.run), ids: values.ids?.split(",").map((x) => x.trim()).filter(Boolean), at: values.at, dryRun });
      return 0;
    case "findings":
      for (const bug of bugsFor(cfg, bugId)) console.log(`${bug.id}: ${await writeFindingsTable(cfg, bug)} rows in findings.csv`);
      return 0;
    case "one-bug":
      return (await oneBug(dryRun)) ? 0 : 1;
    case "charts":
      return (await charts(cfg, dryRun)) ? 0 : 1;
    default:
      console.error(`unknown step "${step}"\n`);
      console.log(HELP);
      return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
