/** One answer on an audit checklist. "n/a" means the item does not apply. */
export type Answer = "yes" | "no" | "n/a";

/** The share of applicable checklist items that passed, from 0 to 100. Returns null when no item applies. */
export function auditScore(answers: Answer[]): number | null {
  const applicable = answers.filter((a) => a !== "n/a");
  if (applicable.length === 0) return null;
  const passed = applicable.filter((a) => a === "yes").length;
  return Math.round((passed / applicable.length) * 100);
}
