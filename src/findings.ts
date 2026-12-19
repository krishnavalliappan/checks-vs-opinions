export interface Finding {
  n: number;
  text: string;
}

/**
 * Splits a review's final answer into its numbered findings ("1. ...", "2) ...").
 * A finding ends at the next number, or at an unindented paragraph after a blank line
 * (such as a closing "Test gaps" note), which is not a numbered finding.
 */
export function parseFindings(answer: string): Finding[] {
  return segments(answer)
    .filter((s) => s.numbered)
    .map((s) => ({ n: s.n ?? 0, text: s.text }));
}

export interface Segment {
  numbered: boolean;
  n: number | null;
  text: string;
}

/** Every part of an answer: the numbered findings and the unnumbered text around them (intro, closing notes). */
export function segments(answer: string): Segment[] {
  if (/^\s*no problems found\.?\s*$/i.test(answer)) return [];
  const out: Segment[] = [];
  let current: Segment | undefined;
  let blank = false;
  for (const line of answer.split("\n")) {
    const m = /^\s{0,3}(?:\*\*)?(\d{1,3})[.)](?:\*\*)?\s+(.*)$/.exec(line);
    if (m) {
      current = { numbered: true, n: Number(m[1]), text: m[2] ?? "" };
      out.push(current);
    } else if ((blank && /^\S/.test(line)) || !current) {
      if (line.trim() === "") {
        blank = true;
        continue;
      }
      current = { numbered: false, n: null, text: line };
      out.push(current);
    } else {
      current.text += "\n" + line;
    }
    blank = line.trim() === "";
  }
  for (const s of out) s.text = s.text.trim();
  return out.filter((s) => s.text !== "");
}

export interface Location {
  file: string;
  lineStart: number | null;
  lineEnd: number | null;
}

const LOC = /`?((?:[\w.@-]+\/)*[\w.@-]+\.(?:[cm]?[jt]sx?|json|vue|svelte|css|scss|html|md|ya?ml|rs|py|go))`?(?:`?\s*(?:\(|,)?\s*(?:line|lines|L)?\s*|:)?(\d+)?(?:\s*[-–]\s*(\d+))?/g;

const MORE_RANGES = /^(?:\s*,\s*\d+(?:\s*[-–]\s*\d+)?)+/;

/** File and line references in a finding, such as "packages/vite/src/node/shortcuts.ts:103-111" or "`index.ts` line 12". */
export function locations(text: string): Location[] {
  const out: Location[] = [];
  for (const m of text.matchAll(LOC)) {
    const file = m[1] ?? "";
    if (/^\d+(\.\d+)+$/.test(file) || file.startsWith(".")) continue;
    out.push({ file, lineStart: m[2] ? Number(m[2]) : null, lineEnd: m[3] ? Number(m[3]) : m[2] ? Number(m[2]) : null });
    if (!m[2]) continue;
    const rest = MORE_RANGES.exec(text.slice((m.index ?? 0) + m[0].length))?.[0] ?? "";
    for (const r of rest.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)) out.push({ file, lineStart: Number(r[1]), lineEnd: Number(r[2] ?? r[1]) });
  }
  return out;
}

/** "high", "medium", "low" or "critical" when the finding states it, else "". */
export function severity(text: string): string {
  const head = text.slice(0, 80).toLowerCase();
  const m = /\b(critical|blocker|high|medium|moderate|low|minor)\b/.exec(head);
  return m?.[1] ?? "";
}

/** The new-side line ranges each file changes in a unified diff with zero context (`git diff -U0`). */
export function changedLines(diff: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file = "";
  for (const line of diff.split("\n")) {
    const f = /^\+\+\+ b\/(.+)$/.exec(line);
    if (f) {
      file = f[1] ?? "";
      out.set(file, []);
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h && file) {
      const start = Number(h[1]);
      const count = h[2] === undefined ? 1 : Number(h[2]);
      out.get(file)?.push([start, start + Math.max(count, 1) - 1]);
    }
  }
  return out;
}

export type DiffPosition = "changed-lines" | "changed-file" | "outside-diff" | "no-location";

/**
 * Where a finding points relative to the PR: at changed lines (within 3 lines of a hunk),
 * elsewhere in a changed file, in a file the PR does not touch, or nowhere specific.
 * Bare file names match a changed file by suffix.
 */
export function diffPosition(locs: Location[], changed: Map<string, [number, number][]>): DiffPosition {
  if (!locs.length) return "no-location";
  let best: DiffPosition = "outside-diff";
  for (const l of locs) {
    const file = [...changed.keys()].find((f) => f === l.file || f.endsWith("/" + l.file));
    if (!file) continue;
    const ranges = changed.get(file) ?? [];
    const s = l.lineStart;
    const e = l.lineEnd ?? s;
    if (s !== null && e !== null && ranges.some(([a, b]) => s <= b + 3 && e >= a - 3)) return "changed-lines";
    best = "changed-file";
  }
  return best;
}
