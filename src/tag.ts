import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { resultsDirFor, type Bug } from "./bugs.ts";
import { readRepoFile, repoRoot, type AgentSpec, type Config } from "./config.ts";
import { parseCsv, toCsv } from "./csv.ts";
import { parseFindings } from "./findings.ts";
import { commandFor, runAgent, sanitize } from "./harness.ts";
import { fill } from "./prompt.ts";
import { loadRuns } from "./review.ts";
import { shellQuote } from "./sh.ts";
import { readyWorkspace } from "./workspace.ts";
import { workspacePath } from "./prepare.ts";
import { requireCanary } from "./doctor.ts";

export const TAGS = ["caught", "partial", "real", "plausible", "noise"] as const;
export type Tag = (typeof TAGS)[number];

export interface BlindFinding {
  id: string;
  text: string;
}

interface KeyRow {
  id: string;
  run_id: string;
  reviewer: string;
  prompt: string;
  item: number;
}

export interface TagAnswer {
  id: string;
  tag: Tag;
  evidence: string;
  reason: string;
}

const MODEL_WORDS = /\b(claude|anthropic|opus|sonnet|haiku|fable|chatgpt|openai|codex|astra|gpt[-\w.]*|gemini|neon)\b/gi;

export function blind(text: string): string {
  return text.replace(MODEL_WORDS, "[model]");
}

/** Deterministic shuffle (mulberry32 + Fisher-Yates), so the blind order can be reproduced from the seed. */
export function shuffle<T>(items: T[], seed: number): T[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function norm(s: string): string {
  return s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\s`*]+/g, " ").trim().toLowerCase();
}

export function evidenceFound(evidence: string, text: string): boolean {
  const e = norm(evidence);
  return e.length > 0 && norm(text).includes(e);
}

/** Reads a tagger's answer and checks that it tags every id exactly once with a known tag. */
export function parseTagAnswer(answer: string, ids: string[]): TagAnswer[] {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("no JSON object in the tagger's answer");
  const parsed = JSON.parse(answer.slice(start, end + 1)) as { tags?: TagAnswer[] };
  const tags = parsed.tags ?? [];
  const seen = new Map<string, TagAnswer>();
  for (const t of tags) {
    if (!ids.includes(t.id)) throw new Error(`unknown finding id ${t.id}`);
    if (seen.has(t.id)) throw new Error(`finding ${t.id} tagged twice`);
    if (!TAGS.includes(t.tag)) throw new Error(`finding ${t.id}: unknown tag "${t.tag}"`);
    seen.set(t.id, t);
  }
  const missing = ids.filter((id) => !seen.has(id));
  if (missing.length) throw new Error(`not tagged: ${missing.join(", ")}`);
  return ids.map((id) => seen.get(id) as TagAnswer);
}

function tagPrompt(cfg: Config, bug: Bug, findings: BlindFinding[]): string {
  return fill(readRepoFile(cfg.prompts.tagger), {
    REPO: bug.repo,
    PR: String(bug.pr),
    PR_TITLE: bug.prTitle,
    KNOWN_BUG: bug.knownBug,
    FINDINGS: JSON.stringify(findings, null, 2),
  });
}

/**
 * The owner's confirmations from an earlier tags.csv, keyed by review, item and final tag,
 * so re-running the taggers never drops a confirmation (and a changed tag needs a new one).
 */
export function previousConfirmations(file: string): Map<string, string> {
  if (!existsSync(file)) return new Map();
  return new Map(parseCsv(readFileSync(file, "utf8")).map((r) => [`${r.run_id}#${r.item}#${r.final_tag}`, r.owner_confirmed ?? "pending"]));
}

export function outcome(tags: string[]): "caught" | "partial" | "missed" {
  if (tags.includes("caught")) return "caught";
  if (tags.includes("partial")) return "partial";
  return "missed";
}

async function runTagger(cfg: Config, spec: AgentSpec, ws: string, prompt: string, dir: string, ids: string[]): Promise<TagAnswer[]> {
  const answerFile = join(dir, "answer.md");
  if (!existsSync(answerFile)) {
    console.log(`tagger ${spec.id} ...`);
    const r = await runAgent(cfg, spec, ws, prompt);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "prompt.md"), prompt);
    writeFileSync(answerFile, sanitize(r.answer) + "\n");
    writeFileSync(join(dir, "transcript.jsonl"), sanitize(r.transcript));
    const meta = {
      tagger: spec.id,
      cli: r.cli,
      cli_version: r.cliVersion,
      node_version: process.version,
      model: r.modelReported,
      effort: r.effort,
      started_at: r.startedAt,
      wall_s: Number((r.wallMs / 1000).toFixed(1)),
      input_tokens: r.usage.input,
      output_tokens: r.usage.output,
      reasoning_tokens: r.usage.reasoning,
      web_requests: r.webRequests,
      exit_code: r.exitCode,
    };
    writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
    console.log(`     exit ${r.exitCode}, ${meta.wall_s}s, ${r.usage.input} in / ${r.usage.output} out tokens`);
    if (r.exitCode !== 0) throw new Error(`tagger ${spec.id} failed; see ${relative(repoRoot, dir)}`);
  } else {
    console.log(`tagger ${spec.id}: reusing ${relative(repoRoot, answerFile)}`);
  }
  return parseTagAnswer(readFileSync(answerFile, "utf8"), ids);
}

export async function tag(cfg: Config, bug: Bug, opts: { dryRun: boolean; tiebreak?: string }): Promise<void> {
  const base = resultsDirFor(cfg, bug);
  const tagDir = join(base, "tagging");
  const runs = new Map(loadRuns(cfg).filter((r) => r.bug === bug.id).map((r) => [r.run_id ?? "", r]));
  if (!runs.size) throw new Error(`no reviews for ${bug.id} in results/runs.csv`);

  const items: Omit<KeyRow, "id">[] = [];
  const texts: string[] = [];
  for (const r of runs.values()) {
    const answer = readFileSync(join(repoRoot, r.dir ?? "", "answer.md"), "utf8");
    for (const f of parseFindings(answer)) {
      items.push({ run_id: r.run_id ?? "", reviewer: r.reviewer ?? "", prompt: r.prompt ?? "", item: f.n });
      texts.push(blind(f.text));
    }
  }
  const order = shuffle(
    items.map((_, i) => i),
    cfg.shuffleSeed + [...bug.id].reduce((s, c) => s + c.charCodeAt(0), 0),
  );
  const key: KeyRow[] = order.map((i, k) => ({ id: `F${String(k + 1).padStart(2, "0")}`, ...(items[i] as Omit<KeyRow, "id">) }));
  const findings: BlindFinding[] = order.map((i, k) => ({ id: `F${String(k + 1).padStart(2, "0")}`, text: texts[i] ?? "" }));
  const ids = findings.map((f) => f.id);
  const prompt = tagPrompt(cfg, bug, findings);

  if (opts.dryRun) {
    console.log(`[dry-run] tag ${bug.id}: ${findings.length} findings from ${runs.size} reviews, shuffled and blinded`);
    for (const t of cfg.taggers) console.log(`  ${t.id}: ${commandFor(cfg, t, workspacePath(cfg.dataDir, bug.id)).map(shellQuote).join(" ")} < prompt.md`);
    console.log(`  tie-break: ${cfg.tiebreaker.id} via ${cfg.tiebreaker.via} for any finding the two taggers disagree on`);
    return;
  }
  mkdirSync(tagDir, { recursive: true });
  writeFileSync(join(tagDir, "findings-blind.json"), JSON.stringify(findings, null, 2) + "\n");
  writeFileSync(join(tagDir, "key.csv"), toCsv(key as unknown as Record<string, unknown>[], ["id", "run_id", "reviewer", "prompt", "item"]));

  await requireCanary(cfg, cfg.taggers.map((t) => t.cli));
  const ws = await readyWorkspace(cfg, bug);
  const [a, b] = cfg.taggers;
  if (!a || !b) throw new Error("experiment.config.json needs two taggers");
  const tagsA = await runTagger(cfg, a, ws, prompt, join(tagDir, a.id), ids);
  const tagsB = await runTagger(cfg, b, ws, prompt, join(tagDir, b.id), ids);

  const disputed = findings.filter((f, i) => tagsA[i]?.tag !== tagsB[i]?.tag);
  let tie = new Map<string, TagAnswer>();
  const tieDir = join(tagDir, cfg.tiebreaker.id);
  if (disputed.length) {
    mkdirSync(tieDir, { recursive: true });
    writeFileSync(join(tieDir, "prompt.md"), tagPrompt(cfg, bug, disputed));
    if (opts.tiebreak) {
      const answer = readFileSync(opts.tiebreak, "utf8");
      writeFileSync(join(tieDir, "answer.md"), sanitize(answer).trim() + "\n");
      tie = new Map(parseTagAnswer(answer, disputed.map((d) => d.id)).map((t) => [t.id, t]));
    } else if (existsSync(join(tieDir, "answer.md"))) {
      tie = new Map(parseTagAnswer(readFileSync(join(tieDir, "answer.md"), "utf8"), disputed.map((d) => d.id)).map((t) => [t.id, t]));
    } else {
      console.log(`\n${disputed.length} disputed findings. Send ${relative(repoRoot, join(tieDir, "prompt.md"))} to ${cfg.tiebreaker.model} (${cfg.tiebreaker.via}, ${cfg.tiebreaker.provider}, ${cfg.tiebreaker.thoughtLevel}), save its JSON answer, then run: pnpm cvo tag ${bug.id} --tiebreak <answer file>`);
    }
  }

  const confirmed = previousConfirmations(join(base, "tags.csv"));
  const rows = findings.map((f, i) => {
    const k = key[i] as KeyRow;
    const ta = tagsA[i] as TagAnswer;
    const tb = tagsB[i] as TagAnswer;
    const tn = tie.get(f.id);
    const final = ta.tag === tb.tag ? ta.tag : (tn?.tag ?? "disputed");
    return {
      finding: f.id,
      run_id: k.run_id,
      reviewer: k.reviewer,
      prompt: k.prompt,
      item: k.item,
      text: f.text,
      [`${a.id}_tag`]: ta.tag,
      [`${a.id}_evidence`]: ta.evidence,
      [`${a.id}_evidence_ok`]: evidenceFound(ta.evidence, f.text),
      [`${b.id}_tag`]: tb.tag,
      [`${b.id}_evidence`]: tb.evidence,
      [`${b.id}_evidence_ok`]: evidenceFound(tb.evidence, f.text),
      tiebreak_tag: tn?.tag ?? "",
      tiebreak_evidence: tn?.evidence ?? "",
      tiebreak_evidence_ok: tn ? evidenceFound(tn.evidence, f.text) : "",
      final_tag: final,
      decided_by: ta.tag === tb.tag ? "both taggers" : tn ? cfg.tiebreaker.id : "nobody yet",
      owner_confirmed: confirmed.get(`${k.run_id}#${k.item}#${final}`) ?? "pending",
    };
  });
  const cols = Object.keys(rows[0] ?? {});
  writeFileSync(join(base, "tags.csv"), toCsv(rows, cols));

  const scores = [...runs.values()].map((r) => {
    const mine = rows.filter((x) => x.run_id === r.run_id).map((x) => String(x.final_tag));
    const count = (t: string) => mine.filter((m) => m === t).length;
    return {
      run_id: r.run_id,
      reviewer: r.reviewer,
      prompt: r.prompt,
      outcome: mine.includes("disputed") && outcome(mine.filter((m) => m !== "disputed")) !== "caught" ? "undecided" : outcome(mine),
      findings: mine.length,
      caught: count("caught"),
      partial: count("partial"),
      real: count("real"),
      plausible: count("plausible"),
      noise: count("noise"),
      disputed: count("disputed"),
      input_tokens: r.input_tokens,
      output_tokens: r.output_tokens,
      reasoning_tokens: r.reasoning_tokens,
      wall_s: r.wall_s,
      owner_confirmed: mine.length > 0 && rows.filter((x) => x.run_id === r.run_id).every((x) => x.owner_confirmed === "yes") ? "yes" : "pending",
    };
  });
  writeFileSync(join(base, "scores.csv"), toCsv(scores, Object.keys(scores[0] ?? {})));
  const agree = findings.length - disputed.length;
  console.log(`\n${bug.id}: ${findings.length} findings; taggers agree on ${agree}/${findings.length}; ${disputed.length} disputed (${tie.size} settled by ${cfg.tiebreaker.id})`);
  for (const s of scores) console.log(`  ${String(s.run_id).padEnd(44)} ${s.outcome.padEnd(9)} noise ${s.noise}/${s.findings}`);
  const pending = rows.filter((x) => x.owner_confirmed !== "yes").length;
  console.log(`saved ${relative(repoRoot, join(base, "tags.csv"))} and scores.csv (${pending} of ${rows.length} tags pending the owner's confirmation)`);
}
