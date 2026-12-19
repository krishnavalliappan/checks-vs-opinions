import { describe, expect, it } from "vitest";
import { c1Html, readC1Html, wilson, type C1Row } from "../src/charts.ts";

describe("95% range", () => {
  it("matches known Wilson intervals", () => {
    const [lo, hi] = wilson(6, 6);
    expect(lo).toBeCloseTo(0.61, 2);
    expect(hi).toBe(1);
    const [lo2, hi2] = wilson(3, 6);
    expect(lo2).toBeCloseTo(0.188, 2);
    expect(hi2).toBeCloseTo(0.812, 2);
  });
});

describe("chart C1", () => {
  it("draws every row so its numbers can be read back from the chart", () => {
    const row: C1Row = { bug: "x-1", label: "x#1", arm: "review", unit: "reviews", n: 6, caught: 4, partial: 1, missed: 1, undecided: 0, rate: "0.667", low95: "0.300", high95: "0.903", status: "draft" };
    const drawn = readC1Html(c1Html([row, { ...row, arm: "check", caught: 6, partial: 0, rate: "1.000" }]));
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toMatchObject({ bug: "x-1", arm: "review", n: "6", caught: "4", partial: "1", rate: "0.667" });
    expect(drawn[1]).toMatchObject({ arm: "check", caught: "6" });
  });
});
