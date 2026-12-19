import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appendScrubbed, writeScrubbed } from "./scrub.ts";
import { join, relative } from "node:path";
import { resultsDirFor, type Bug } from "./bugs.ts";
import { readRepoFile, repoRoot, type AgentSpec, type Config } from "./config.ts";
import { parseCsv, toCsv } from "./csv.ts";
import { parseFindings } from "./findings.ts";
import { commandFor, runAgent, sanitize } from "./harness.ts";
import { fill } from "./prompt.ts";
import { reviewRuns, runFailure } from "./review.ts";
import { recordFailed, recordRun } from "./runlog.ts";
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

export interface Confirmation {
  status: string;
  at: string;
}

/**
 * The owner's confirmations from an earlier tags.csv, keyed by review, item and final tag,
 * so re-running the taggers never drops a confirmation (and a changed tag needs a new one).
 */
export function previousConfirmations(file: string): Map<string, Confirmation> {
  if (!existsSync(file)) return new Map();
  return new Map(
    parseCsv(readFileSync(file, "utf8")).map((r) => [`${r.run_id}#${r.item}#${r.final_tag}`, { status: r.owner_confirmed ?? "pending", at: r.owner_confirmed_at ?? "" }]),
  );
}

export function outcome(tags: string[]): "caught" | "partial" | "missed" {
  if (tags.includes("caught")) return "caught";
  if (tags.includes("partial")) return "partial";
  return "missed";
}

/** Finding ids: F01... for run 1 (as in the pilot), R2-F01... for later runs. */
export function findingId(run: number, k: number): string {
  return `${run === 1 ? "" : `R${run}-`}F${String(k + 1).padStart(2, "0")}`;
}

export function runOf(runId: string): number {
  return Number(/__r(\d+)$/.exec(runId)?.[1] ?? 0);
}

/** Why a tagger run must not be used: any review failure, or an answer that is not one valid tag per finding. */
export function taggerFailure(r: { exitCode: number; webRequests: number; timedOut: boolean; interrupted?: boolean; answer: string }, ids: string[]): string | undefined {
  const failure = r.interrupted ? "interrupted" : runFailure(r.exitCode, r.webRequests, r.timedOut, r.answer);
  if (failure) return failure;
  try {
    parseTagAnswer(r.answer, ids);
  } catch (e) {
    return `invalid answer: ${(e as Error).message}`;
  }
  return undefined;
}

async function runTagger(cfg: Config, spec: AgentSpec, ws: string, prompt: string, dir: string, ids: string[], bug: Bug, run: number): Promise<TagAnswer[]> {
  const answerFile = join(dir, "answer.md");
  if (!existsSync(answerFile)) {
    console.log(`tagger ${spec.id} ...`);
    const r = await runAgent(cfg, spec, ws, prompt);
    const ident = { run_id: `${bug.id}__tag__${spec.id}__r${run}`, kind: "tagger" as const, bug: bug.id, set: bug.set, reviewer: spec.id, prompt: "tagger", run };
    const failure = taggerFailure(r, ids);
    if (failure) {
      await recordFailed(cfg, dir, ident, r, prompt, ws, failure);
      throw new Error(`tagger ${spec.id} ${failure}; logs kept in ${relative(repoRoot, dir)}/raw/failed/`);
    }
    const meta = await recordRun(cfg, dir, ident, r, prompt, ws, { findings: ids.length });
    console.log(`     ${meta.wall_s}s, ${meta.input_tokens} in / ${meta.output_tokens} out tokens, ${meta.tool_calls} tool calls`);
  } else {
    console.log(`tagger ${spec.id}: reusing ${relative(repoRoot, answerFile)}`);
  }
  return parseTagAnswer(readFileSync(answerFile, "utf8"), ids);
}

export interface TagOptions {
  dryRun: boolean;
  run: number;
  tiebreak?: string;
  tiebreakRaw?: string;
}

export async function tag(cfg: Config, bug: Bug, opts: TagOptions): Promise<void> {
  const base = resultsDirFor(cfg, bug);
  const tagDir = join(base, "tagging", `r${opts.run}`);
  const runs = new Map(
    reviewRuns(cfg, bug.id)
      .filter((r) => Number(r.run) === opts.run)
      .map((r) => [r.run_id ?? "", r]),
  );
  if (!runs.size) throw new Error(`no run ${opts.run} reviews for ${bug.id} in results/runs.csv`);

  const items: Omit<KeyRow, "id">[] = [];
  const texts: string[] = [];
  for (const r of runs.values()) {
    const answer = readFileSync(join(repoRoot, r.dir ?? "", "answer.md"), "utf8");
    for (const f of parseFindings(answer)) {
      items.push({ run_id: r.run_id ?? "", reviewer: r.reviewer ?? "", prompt: r.prompt ?? "", item: f.n });
      texts.push(blind(f.text));
    }
  }
  const seed = cfg.shuffleSeed + [...bug.id].reduce((s, c) => s + c.charCodeAt(0), 0) + (opts.run - 1) * 1000;
  const order = shuffle(
    items.map((_, i) => i),
    seed,
  );
  const key: KeyRow[] = order.map((i, k) => ({ id: findingId(opts.run, k), ...(items[i] as Omit<KeyRow, "id">) }));
  const findings: BlindFinding[] = order.map((i, k) => ({ id: findingId(opts.run, k), text: texts[i] ?? "" }));
  const ids = findings.map((f) => f.id);
  const prompt = tagPrompt(cfg, bug, findings);

  if (opts.dryRun) {
    console.log(`[dry-run] tag ${bug.id} run ${opts.run}: ${findings.length} findings from ${runs.size} reviews, shuffled (seed ${seed}) and blinded`);
    for (const t of cfg.taggers) console.log(`  ${t.id}: ${commandFor(cfg, t, workspacePath(cfg.dataDir, bug.id)).map(shellQuote).join(" ")} < prompt.md`);
    console.log(`  tie-break: ${cfg.tiebreaker.id} via ${cfg.tiebreaker.via} for any finding the two taggers disagree on`);
    return;
  }
  mkdirSync(tagDir, { recursive: true });
  writeScrubbed(join(tagDir, "findings-blind.json"), JSON.stringify(findings, null, 2) + "\n");
  writeScrubbed(join(tagDir, "key.csv"), toCsv(key as unknown as Record<string, unknown>[], ["id", "run_id", "reviewer", "prompt", "item"]));

  await requireCanary(cfg, cfg.taggers.map((t) => t.cli));
  const ws = await readyWorkspace(cfg, bug);
  const [a, b] = cfg.taggers;
  if (!a || !b) throw new Error("experiment.config.json needs two taggers");
  const tagsA = await runTagger(cfg, a, ws, prompt, join(tagDir, a.id), ids, bug, opts.run);
  const tagsB = await runTagger(cfg, b, ws, prompt, join(tagDir, b.id), ids, bug, opts.run);

  const disputed = findings.filter((f, i) => tagsA[i]?.tag !== tagsB[i]?.tag);
  let tie = new Map<string, TagAnswer>();
  const tieDir = join(tagDir, cfg.tiebreaker.id);
  if (disputed.length) {
    mkdirSync(tieDir, { recursive: true });
    writeScrubbed(join(tieDir, "prompt.md"), tagPrompt(cfg, bug, disputed));
    if (opts.tiebreakRaw) {
      mkdirSync(join(tieDir, "raw"), { recursive: true });
      writeFileSync(join(tieDir, "raw", "t3-thread.json"), sanitize(readFileSync(opts.tiebreakRaw, "utf8")));
    }
    if (opts.tiebreak) {
      const answer = sanitize(readFileSync(opts.tiebreak, "utf8"));
      writeFileSync(join(tieDir, "answer.md"), answer.trim() + "\n");
      tie = new Map(parseTagAnswer(answer, disputed.map((d) => d.id)).map((t) => [t.id, t]));
    } else if (existsSync(join(tieDir, "answer.md"))) {
      tie = new Map(parseTagAnswer(readFileSync(join(tieDir, "answer.md"), "utf8"), disputed.map((d) => d.id)).map((t) => [t.id, t]));
    } else {
      console.log(`\n${disputed.length} disputed findings. Send ${relative(repoRoot, join(tieDir, "prompt.md"))} to ${cfg.tiebreaker.model} (${cfg.tiebreaker.via}, ${cfg.tiebreaker.provider}, ${cfg.tiebreaker.thoughtLevel}), save its JSON answer (and the raw thread), then run: pnpm cvo tag ${bug.id} --run ${opts.run} --tiebreak <answer file> --tiebreak-raw <thread json>`);
    }
  }

  const tagsFile = join(base, "tags.csv");
  const confirmed = previousConfirmations(tagsFile);
  const rows: Record<string, unknown>[] = findings.map((f, i) => {
    const k = key[i] as KeyRow;
    const ta = tagsA[i] as TagAnswer;
    const tb = tagsB[i] as TagAnswer;
    const tn = tie.get(f.id);
    const final = ta.tag === tb.tag ? ta.tag : (tn?.tag ?? "disputed");
    const c = confirmed.get(`${k.run_id}#${k.item}#${final}`);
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
      [`${a.id}_reason`]: ta.reason,
      [`${b.id}_tag`]: tb.tag,
      [`${b.id}_evidence`]: tb.evidence,
      [`${b.id}_evidence_ok`]: evidenceFound(tb.evidence, f.text),
      [`${b.id}_reason`]: tb.reason,
      tiebreak_tag: tn?.tag ?? "",
      tiebreak_evidence: tn?.evidence ?? "",
      tiebreak_evidence_ok: tn ? evidenceFound(tn.evidence, f.text) : "",
      tiebreak_reason: tn?.reason ?? "",
      final_tag: final,
      decided_by: ta.tag === tb.tag ? "both taggers" : tn ? cfg.tiebreaker.id : "nobody yet",
      owner_confirmed: c?.status ?? "pending",
      owner_confirmed_at: c?.at ?? "",
    };
  });
  const others = existsSync(tagsFile) ? parseCsv(readFileSync(tagsFile, "utf8")).filter((r) => r.run_id && runOf(r.run_id) !== opts.run) : [];
  const all = [...others, ...rows].sort((x, y) => runOf(String(x.run_id)) - runOf(String(y.run_id)) || String(x.finding).localeCompare(String(y.finding)));
  const cols = Object.keys(rows[0] ?? {});
  writeScrubbed(tagsFile, toCsv(all, cols));
  writeScores(cfg, bug);

  const agree = findings.length - disputed.length;
  console.log(`\n${bug.id} run ${opts.run}: ${findings.length} findings; taggers agree on ${agree}/${findings.length}; ${disputed.length} disputed (${tie.size} settled by ${cfg.tiebreaker.id})`);
  const pending = all.filter((x) => x.owner_confirmed !== "yes").length;
  console.log(`saved ${relative(repoRoot, tagsFile)} and scores.csv (${pending} of ${all.length} tags pending the owner's confirmation)`);
}

/** Rebuilds scores.csv (one row per review) from tags.csv and runs.csv. */
export function writeScores(cfg: Config, bug: Bug): void {
  const base = resultsDirFor(cfg, bug);
  const tags = parseCsv(readFileSync(join(base, "tags.csv"), "utf8"));
  const taggedRuns = new Set(tags.map((t) => runOf(t.run_id ?? "")));
  const runs = reviewRuns(cfg, bug.id).filter((r) => taggedRuns.has(Number(r.run)));
  const scores = runs.map((r) => {
    const mineRows = tags.filter((x) => x.run_id === r.run_id);
    const mine = mineRows.map((x) => x.final_tag ?? "");
    const count = (t: string) => mine.filter((m) => m === t).length;
    return {
      run_id: r.run_id,
      reviewer: r.reviewer,
      prompt: r.prompt,
      run: r.run,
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
      owner_confirmed: mineRows.length === 0 ? "n/a" : mineRows.every((x) => x.owner_confirmed === "yes") ? "yes" : "pending",
    };
  });
  writeScrubbed(join(base, "scores.csv"), toCsv(scores, Object.keys(scores[0] ?? {})));
  for (const s of scores) console.log(`  ${String(s.run_id).padEnd(44)} ${s.outcome.padEnd(9)} noise ${s.noise}/${s.findings}  confirmed=${s.owner_confirmed}`);
}

/**
 * Records the owner's confirmation of tags: sets owner_confirmed=yes and the time in
 * tags.csv, and appends one line per tag to confirmations.jsonl.
 */
export function confirm(cfg: Config, bug: Bug, opts: { run: number; ids?: string[]; at?: string; dryRun: boolean }): number {
  const base = resultsDirFor(cfg, bug);
  const file = join(base, "tags.csv");
  const header = (readFileSync(file, "utf8").split("\n")[0] ?? "").split(",");
  const cols = header.includes("owner_confirmed_at") ? header : [...header, "owner_confirmed_at"];
  const rows = parseCsv(readFileSync(file, "utf8"));
  const at = opts.at ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(at))) throw new Error(`--at "${at}" is not a date`);
  const hits = rows.filter((r) => runOf(r.run_id ?? "") === opts.run && (!opts.ids || opts.ids.includes(r.finding ?? "")));
  if (opts.ids) {
    const missing = opts.ids.filter((id) => !hits.some((h) => h.finding === id));
    if (missing.length) throw new Error(`not found in run ${opts.run}: ${missing.join(", ")}`);
  }
  const open = hits.filter((h) => h.final_tag === "disputed").map((h) => h.finding);
  if (open.length) throw new Error(`${open.join(", ")} still disputed; settle them first (tie-break or the owner's tag)`);
  if (opts.dryRun) {
    console.log(`[dry-run] would confirm ${hits.length} tags of ${bug.id} run ${opts.run} at ${at}`);
    return hits.length;
  }
  for (const h of hits) {
    h.owner_confirmed = "yes";
    h.owner_confirmed_at = at;
    appendScrubbed(join(base, "confirmations.jsonl"), JSON.stringify({ at, bug: bug.id, finding: h.finding, run_id: h.run_id, item: h.item, final_tag: h.final_tag, by: "owner" }) + "\n");
  }
  writeScrubbed(file, toCsv(rows, cols));
  writeScores(cfg, bug);
  console.log(`confirmed ${hits.length} tags of ${bug.id} run ${opts.run} at ${at}`);
  return hits.length;
}
