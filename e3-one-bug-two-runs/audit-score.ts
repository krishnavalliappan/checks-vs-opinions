/** One answer on an audit checklist. "n/a" means the item does not apply. */
export type Answer = "yes" | "no" | "n/a";

/** The share of checklist items that passed, from 0 to 100. Returns null when there are no answers. */
export function auditScore(answers: Answer[]): number | null {
  if (answers.length === 0) return null;
  const passed = answers.filter((a) => a === "yes").length;
  return Math.round((passed / answers.length) * 100);
}
