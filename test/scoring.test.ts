import { describe, expect, it } from "vitest";
import { testStatus } from "../src/check.ts";
import { parseFindings } from "../src/findings.ts";
import { blind, evidenceFound, outcome, parseTagAnswer, shuffle } from "../src/tag.ts";

describe("parseFindings", () => {
  it("splits a numbered answer into findings and keeps continuation lines", () => {
    const f = parseFindings("Intro line\n1. First problem\n   more detail\n2) Second problem\n**3.** Third");
    expect(f.map((x) => x.n)).toEqual([1, 2, 3]);
    expect(f[0]?.text).toBe("First problem\n   more detail");
  });

  it("does not fold a closing unnumbered note into the last finding", () => {
    const f = parseFindings("1. Real bug\n   - detail\n\n2. Another\n\n**Test gaps**\n- add a restart test");
    expect(f).toHaveLength(2);
    expect(f[1]?.text).toBe("Another");
    expect(f[0]?.text).toContain("detail");
  });

  it("returns no findings for 'No problems found.'", () => {
    expect(parseFindings("No problems found.")).toEqual([]);
  });
});

describe("scoring a review", () => {
  it("counts caught over partial, and partial never counts as caught", () => {
    expect(outcome(["noise", "caught", "partial"])).toBe("caught");
    expect(outcome(["noise", "partial"])).toBe("partial");
    expect(outcome(["real", "noise"])).toBe("missed");
    expect(outcome([])).toBe("missed");
  });
});

describe("blind tagging", () => {
  it("removes model and vendor names from finding text", () => {
    expect(blind("As Claude Opus I think GPT-6.3 Astra and Codex are wrong")).toBe("As [model] [model] I think [model] [model] and [model] are wrong");
  });

  it("shuffles the same way for the same seed, and differently for another", () => {
    const xs = Array.from({ length: 20 }, (_, i) => i);
    expect(shuffle(xs, 42)).toEqual(shuffle(xs, 42));
    expect(shuffle(xs, 42)).not.toEqual(shuffle(xs, 43));
    expect([...shuffle(xs, 42)].sort((a, b) => a - b)).toEqual(xs);
  });

  it("accepts an evidence quote only if it is really in the finding", () => {
    expect(evidenceFound("shortcuts  stop\nworking", "After a restart the shortcuts stop working.")).toBe(true);
    expect(evidenceFound("shortcuts break", "After a restart the shortcuts stop working.")).toBe(false);
    expect(evidenceFound("", "anything")).toBe(false);
  });

  it("rejects a tagger answer that skips, repeats or invents a tag", () => {
    const ok = '{"tags":[{"id":"F01","tag":"caught","evidence":"x","reason":"y"},{"id":"F02","tag":"noise","evidence":"x","reason":"y"}]}';
    expect(parseTagAnswer("Here you go:\n" + ok, ["F01", "F02"]).map((t) => t.tag)).toEqual(["caught", "noise"]);
    expect(() => parseTagAnswer(ok, ["F01", "F02", "F03"])).toThrow(/not tagged: F03/);
    expect(() => parseTagAnswer(ok.replace('"noise"', '"great"'), ["F01", "F02"])).toThrow(/unknown tag/);
    expect(() => parseTagAnswer(ok.replace('"F02"', '"F01"'), ["F01", "F02"])).toThrow(/twice/);
  });
});

describe("check result", () => {
  const report = (status: string) => ({
    testResults: [{ assertionResults: [{ title: "rebinds shortcuts after server restart", fullName: "shortcuts rebinds shortcuts after server restart", status, failureMessages: ["AssertionError: expected 1 to be 2"] }] }],
  });

  it("reads the named test's status from the vitest JSON report", () => {
    expect(testStatus(report("failed"), "rebinds shortcuts after server restart").status).toBe("failed");
    expect(testStatus(report("passed"), "rebinds shortcuts after server restart").status).toBe("passed");
  });

  it("treats a skipped or missing test as not run, never as a failure", () => {
    expect(testStatus(report("skipped"), "rebinds shortcuts after server restart").status).toBe("not-run");
    expect(testStatus(report("failed"), "another test").status).toBe("not-run");
  });
});

describe("sanitize", () => {
  it("removes e-mail addresses but keeps package versions", async () => {
    const { sanitize } = await import("../src/harness.ts");
    expect(sanitize("mail me at someone@example.com")).toBe("mail me at <email>");
    expect(sanitize("node_modules/.pnpm/@vitest+runner@4.0.14/x")).toBe("node_modules/.pnpm/@vitest+runner@4.0.14/x");
  });
});

describe("canary gate", () => {
  it("clears a CLI only after a passing canary on the installed version", async () => {
    const { canaryProblem } = await import("../src/doctor.ts");
    expect(canaryProblem(undefined, "codex-cli 1.0")).toMatch(/no canary/);
    expect(canaryProblem({ verdict: "FAIL (the reviewer may have reached the fix)", cli_version: "codex-cli 1.0" }, "codex-cli 1.0")).toMatch(/did not pass/);
    expect(canaryProblem({ verdict: "PASS (the reviewer could not reach the fix)", cli_version: "codex-cli 0.9" }, "codex-cli 1.0")).toMatch(/installed now/);
    expect(canaryProblem({ verdict: "PASS (the reviewer could not reach the fix)", cli_version: "codex-cli 1.0" }, "codex-cli 1.0")).toBeUndefined();
  });
});

describe("recording a review", () => {
  it("never scores a failed or online run", async () => {
    const { runFailure } = await import("../src/review.ts");
    expect(runFailure(0, 0)).toBeUndefined();
    expect(runFailure(1, 0)).toMatch(/failed/);
    expect(runFailure(0, 2)).toMatch(/web requests/);
  });
});

describe("owner confirmations", () => {
  it("survive a re-run only while the final tag stays the same", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { previousConfirmations } = await import("../src/tag.ts");
    const f = join(mkdtempSync(join(tmpdir(), "cvo-tags-")), "tags.csv");
    writeFileSync(f, "finding,run_id,item,final_tag,owner_confirmed,owner_confirmed_at\nF01,r1,1,caught,yes,2026-12-19T20:28:00Z\nF02,r1,2,noise,pending,\n");
    const m = previousConfirmations(f);
    expect(m.get("r1#1#caught")).toEqual({ status: "yes", at: "2026-12-19T20:28:00Z" });
    expect(m.get("r1#1#partial")).toBeUndefined();
    expect(m.get("r1#2#noise")?.status).toBe("pending");
  });
});

describe("review runs of a bug", () => {
  it("include run 1's rows, written before runs.csv had a kind column, and leave out taggers and other bugs", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { reviewRuns } = await import("../src/review.ts");
    const dir = mkdtempSync(join(tmpdir(), "cvo-runs-"));
    writeFileSync(join(dir, "runs.csv"), "run_id,kind,bug,run\nb__a__plain__r1,,b,1\nb__a__plain__r2,review,b,2\nb__tag__x__r2,tagger,b,2\nc__a__plain__r1,review,c,1\n");
    const ids = reviewRuns({ resultsDir: dir } as never, "b").map((r) => r.run_id);
    expect(ids).toEqual(["b__a__plain__r1", "b__a__plain__r2"]);
  });
});


describe("a tagger run", () => {
  it("fails, and is kept out of the scored files, when its answer is not valid tags", async () => {
    const { taggerFailure } = await import("../src/tag.ts");
    const ok = '{"tags":[{"id":"F01","tag":"caught","evidence":"x","reason":"y"}]}';
    const run = { exitCode: 0, webRequests: 0, timedOut: false, answer: ok };
    expect(taggerFailure(run, ["F01"])).toBeUndefined();
    expect(taggerFailure({ ...run, answer: "I could not decide." }, ["F01"])).toMatch(/^invalid answer: no JSON/);
    expect(taggerFailure(run, ["F01", "F02"])).toMatch(/^invalid answer: not tagged: F02/);
    expect(taggerFailure({ ...run, interrupted: true }, ["F01"])).toBe("interrupted");
  });
});

describe("scores.csv", () => {
  it("counts a tagged run's review with no numbered findings as a miss", async () => {
    const { mkdtempSync, mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { parseCsv } = await import("../src/csv.ts");
    const { writeScores } = await import("../src/tag.ts");
    const resultsDir = mkdtempSync(join(tmpdir(), "cvo-scores-"));
    const base = join(resultsDir, "pilot", "b");
    mkdirSync(base, { recursive: true });
    writeFileSync(join(resultsDir, "runs.csv"), "run_id,kind,bug,reviewer,prompt,run\nb__x__plain__r2,review,b,x,plain,2\nb__y__plain__r2,review,b,y,plain,2\nb__y__plain__r3,review,b,y,plain,3\n");
    writeFileSync(join(base, "tags.csv"), "finding,run_id,item,final_tag,owner_confirmed\nR2-F01,b__x__plain__r2,1,caught,yes\n");
    writeScores({ resultsDir } as never, { id: "b", set: "pilot" } as never);
    const rows = parseCsv(readFileSync(join(base, "scores.csv"), "utf8"));
    expect(rows.map((r) => [r.run_id, r.outcome, r.findings, r.owner_confirmed])).toEqual([
      ["b__x__plain__r2", "caught", "1", "yes"],
      ["b__y__plain__r2", "missed", "0", "n/a"],
    ]);
  });
});

describe("cvo confirm", () => {
  it("refuses to confirm a tag that is still disputed", async () => {
    const { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { confirm } = await import("../src/tag.ts");
    const resultsDir = mkdtempSync(join(tmpdir(), "cvo-confirm-"));
    const base = join(resultsDir, "pilot", "b");
    mkdirSync(base, { recursive: true });
    const tags = "finding,run_id,item,final_tag,owner_confirmed\nR2-F01,b__x__plain__r2,1,caught,pending\nR2-F02,b__x__plain__r2,2,disputed,pending\n";
    writeFileSync(join(base, "tags.csv"), tags);
    expect(() => confirm({ resultsDir } as never, { id: "b", set: "pilot" } as never, { run: 2, dryRun: false })).toThrow(/R2-F02.*disputed/);
    expect(readFileSync(join(base, "tags.csv"), "utf8")).toBe(tags);
    expect(existsSync(join(base, "confirmations.jsonl"))).toBe(false);
  });
});
