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
  if (/^\s*no problems found\.?\s*$/i.test(answer)) return [];
  const out: Finding[] = [];
  let current: Finding | undefined;
  let blank = false;
  for (const line of answer.split("\n")) {
    const m = /^\s{0,3}(?:\*\*)?(\d{1,3})[.)](?:\*\*)?\s+(.*)$/.exec(line);
    if (m) {
      current = { n: Number(m[1]), text: m[2] ?? "" };
      out.push(current);
    } else if (blank && /^\S/.test(line)) {
      current = undefined;
    } else if (current) {
      current.text += "\n" + line;
    }
    blank = line.trim() === "";
  }
  for (const f of out) f.text = f.text.trim();
  return out;
}
