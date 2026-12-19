import { describe, expect, it } from "vitest";
import { c4Html, readC4Html, replayProblems, summarize, type OneBugRun } from "../src/one-bug.ts";

describe("one bug, two runs", () => {
  it("reads expected and received values from a failing vitest report", () => {
    const s = summarize({
      numPassedTests: 1,
      numFailedTests: 1,
      testResults: [{ assertionResults: [{ title: "does not count n/a items against the score", status: "failed", failureMessages: ["AssertionError: expected 50 to be 100 // Object.is equality"] }] }],
    });
    expect(s).toEqual({ status: "failed", passed: 1, failed: 1, failing_test: "does not count n/a items against the score", expected: "100", received: "50" });
  });

  it("reports a clean run as passed", () => {
    expect(summarize({ numPassedTests: 2, numFailedTests: 0, testResults: [] }).status).toBe("passed");
  });

  it("draws C4 so each run's numbers can be read back", () => {
    const base: OneBugRun = { run: 1, label: "test commit", sha: "1234567890", subject: "s", status: "failed", passed: 1, failed: 1, failing_test: "t", expected: "100", received: "50", exit_code: 1, output: "" };
    const drawn = readC4Html(c4Html([base, { ...base, run: 2, status: "passed", passed: 2, failed: 0, expected: "", received: "" }]));
    expect(drawn[0]).toMatchObject({ run: "1", sha: "1234567", status: "failed", expected: "100", received: "50" });
    expect(drawn[1]).toMatchObject({ run: "2", status: "passed", passed: "2" });
  });
});

describe("replay check", () => {
  const fail = { status: "failed" as const, failing_test: "does not count n/a items against the score", expected: "100", received: "50", exit_code: 1, passed: 1, failed: 1 };
  const pass = { status: "passed" as const, failing_test: "", expected: "", received: "", exit_code: 0, passed: 2, failed: 0 };

  it("accepts the right failure followed by a full pass", () => {
    expect(replayProblems([fail, pass])).toEqual([]);
  });

  it("rejects a run 1 that fails for another reason", () => {
    expect(replayProblems([{ ...fail, failing_test: "another test" }, pass])).toHaveLength(1);
    expect(replayProblems([{ ...fail, received: "0" }, pass])).toHaveLength(1);
  });

  it("rejects a run 2 that exits non-zero or runs fewer tests", () => {
    expect(replayProblems([fail, { ...pass, exit_code: 1 }])).toHaveLength(1);
    expect(replayProblems([fail, { ...pass, passed: 0 }])).toHaveLength(1);
  });
});
