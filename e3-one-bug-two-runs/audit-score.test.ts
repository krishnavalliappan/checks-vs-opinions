import { describe, expect, it } from "vitest";
import { auditScore } from "./audit-score.ts";

describe("auditScore", () => {
  it("does not count n/a items against the score", () => {
    expect(auditScore(["yes", "n/a"])).toBe(100);
  });

  it("scores half when one of two items fails", () => {
    expect(auditScore(["yes", "no"])).toBe(50);
  });
});
