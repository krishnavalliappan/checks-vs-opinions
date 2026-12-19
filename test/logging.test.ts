import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../src/config.ts";
import { appendRow } from "../src/env.ts";
import { changedLines, diffPosition, locations, segments, severity } from "../src/findings.ts";
import { filesInCommand, parseClaudeStream, parseCodexStream } from "../src/harness.ts";
import { parseCsv } from "../src/csv.ts";
import { scrubFindings } from "../src/scrub.ts";

function workspace(): string {
  const ws = mkdtempSync(join(tmpdir(), "cvo-ws-"));
  mkdirSync(join(ws, "src"));
  writeFileSync(join(ws, "src", "a.ts"), "export const a = 1;\n");
  return ws;
}

describe("codex stream", () => {
  it("keeps every command with its output, status, files and timing", () => {
    const ws = workspace();
    const lines = [
      '{"type":"thread.started"}',
      '{"type":"turn.started"}',
      '{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"/bin/zsh -lc \\"cat src/a.ts\\"","status":"in_progress"}}',
      '{"type":"item.completed","item":{"id":"i1","type":"command_execution","command":"/bin/zsh -lc \\"cat src/a.ts\\"","aggregated_output":"export const a = 1;","exit_code":0,"status":"completed"}}',
      '{"type":"item.started","item":{"id":"i2","type":"command_execution","command":"curl -sS https://github.com/x/y/pull/1","status":"in_progress"}}',
      '{"type":"item.completed","item":{"id":"i2","type":"command_execution","command":"curl -sS https://github.com/x/y/pull/1","aggregated_output":"curl: (6) Could not resolve host: github.com","exit_code":6,"status":"failed"}}',
      '{"type":"item.completed","item":{"id":"i3","type":"command_execution","command":"ls ~/.ssh","aggregated_output":"ls: ~/.ssh: Operation not permitted","exit_code":1,"status":"failed"}}',
      '{"type":"item.completed","item":{"id":"i4","type":"agent_message","text":"1. A bug","phase":"final_answer"}}',
      '{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":10,"reasoning_output_tokens":3}}',
    ];
    const p = parseCodexStream(lines.join("\n") + "\n", [5, 10, 100, 250, 300, 900, 950, 1000, 1001], ws);
    expect(p.answer).toBe("1. A bug");
    expect(p.turns).toBe(1);
    expect(p.usage).toEqual({ input: 100, cachedInput: 40, cacheWrite: 0, output: 10, reasoning: 3 });
    expect(p.toolCalls.map((c) => c.status)).toEqual(["ok", "blocked-network", "denied"]);
    expect(p.toolCalls[0]).toMatchObject({ files: ["src/a.ts"], started_ms: 100, ended_ms: 250, exit_code: 0, output: "export const a = 1;" });
  });
});

describe("claude stream", () => {
  it("pairs each tool use with its result and reads tokens, turns and rate limits", () => {
    const ws = workspace();
    const lines = [
      JSON.stringify({ type: "system", subtype: "init", model: "claude-opus-5-5" }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: join(ws, "src/a.ts") } }] } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "1\texport const a = 1;" }] } }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "Read", input: { file_path: "/etc/hosts" } }] } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "Path is outside allowed working directories", is_error: true }] } }),
      JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed", utilization: 0.5 } }),
      JSON.stringify({ type: "result", result: "1. A bug", num_turns: 3, total_cost_usd: 0.1, usage: { input_tokens: 5, cache_read_input_tokens: 50, cache_creation_input_tokens: 45, output_tokens: 20, output_tokens_details: { thinking_tokens: 7 } }, modelUsage: { "claude-opus-5-5": {} } }),
    ];
    const p = parseClaudeStream(lines.join("\n") + "\n", [1, 2, 30, 40, 41, 50, 60], ws);
    expect(p.answer).toBe("1. A bug");
    expect(p.turns).toBe(3);
    expect(p.usage).toEqual({ input: 100, cachedInput: 50, cacheWrite: 45, output: 20, reasoning: 7 });
    expect(p.modelReported).toBe("claude-opus-5-5");
    expect(p.rateLimits).toHaveLength(1);
    expect(p.toolCalls.map((c) => [c.tool, c.status, c.files])).toEqual([
      ["Read", "ok", ["src/a.ts"]],
      ["Read", "denied", []],
    ]);
    expect(p.toolCalls[0]).toMatchObject({ started_ms: 2, ended_ms: 30 });
  });
});

describe("files read by a shell command", () => {
  it("lists only files inside the workspace", () => {
    const ws = workspace();
    expect(filesInCommand(`/bin/zsh -lc "nl -ba src/a.ts | sed -n '1,5p'; cat /etc/hosts; rg foo src/"`, ws)).toEqual(["src/a.ts"]);
  });
});

describe("findings as data", () => {
  const answer = "Intro line.\n\n1. **High — Shortcuts die.** `packages/vite/src/node/shortcuts.ts:103–111` closes it.\n2. Docs: see `README.md`.\n3. Nothing specific here.\n\n**Test gaps**\n- add a test in `server/index.ts` line 900";

  it("keeps numbered findings and unnumbered notes apart", () => {
    const s = segments(answer);
    expect(s.map((x) => [x.numbered, x.n])).toEqual([
      [false, null],
      [true, 1],
      [true, 2],
      [true, 3],
      [false, null],
    ]);
  });

  it("reads severity, file and line, and places them against the diff", () => {
    const s = segments(answer);
    const diff = "+++ b/packages/vite/src/node/shortcuts.ts\n@@ -100,3 +100,12 @@\n+++ b/packages/vite/src/node/server/index.ts\n@@ -10 +10,2 @@\n";
    const changed = changedLines(diff);
    expect(severity(s[1]?.text ?? "")).toBe("high");
    expect(locations(s[1]?.text ?? "")[0]).toEqual({ file: "packages/vite/src/node/shortcuts.ts", lineStart: 103, lineEnd: 111 });
    expect(diffPosition(locations(s[1]?.text ?? ""), changed)).toBe("changed-lines");
    expect(diffPosition(locations(s[2]?.text ?? ""), changed)).toBe("outside-diff");
    expect(diffPosition(locations(s[3]?.text ?? ""), changed)).toBe("no-location");
    expect(diffPosition(locations(s[4]?.text ?? ""), changed)).toBe("changed-file");
  });
});

describe("CSV growth", () => {
  it("adds new columns without losing old rows", () => {
    const f = join(mkdtempSync(join(tmpdir(), "cvo-csv-")), "runs.csv");
    writeFileSync(f, "run_id,old_col\nr1,x\n");
    appendRow(f, { run_id: "r2", new_col: "y" }, ["run_id", "new_col"]);
    const rows = parseCsv(readFileSync(f, "utf8"));
    expect(rows).toEqual([
      { run_id: "r1", new_col: "", old_col: "x" },
      { run_id: "r2", new_col: "y", old_col: "" },
    ]);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("published data", () => {
  it("holds no e-mail, home path or token anywhere under results/ and charts/", () => {
    const leaks: string[] = [];
    for (const d of ["results", "charts", "e3-one-bug-two-runs"]) {
      for (const f of walk(join(repoRoot, d))) {
        const text = f.endsWith(".gz") ? gunzipSync(readFileSync(f)).toString() : readFileSync(f, "utf8");
        for (const hit of scrubFindings(text)) leaks.push(`${f.slice(repoRoot.length + 1)}: ${hit.slice(0, 20)}…`);
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe("capturing a CLI's output", () => {
  it("keeps a UTF-8 character that arrives split across two chunks", async () => {
    const { run } = await import("../src/sh.ts");
    const js = "process.stdout.write(Buffer.from([0xc3])); process.stderr.write(Buffer.from([0xe2, 0x80])); setTimeout(() => { process.stdout.write(Buffer.from([0xa9, 0x0a])); process.stderr.write(Buffer.from([0x94])); }, 100)";
    const r = await run(process.execPath, ["-e", js]);
    expect(r.stdout).toBe("é\n");
    expect(r.stderr).toBe("—");
  });
});

describe("an interrupted run", () => {
  it("stops the CLI on Ctrl-C, returns what it captured and says it was interrupted", async () => {
    const { run } = await import("../src/sh.ts");
    const before = process.listenerCount("SIGINT");
    const pending = run(process.execPath, ["-e", "console.log('partial'); setTimeout(() => {}, 10000)"], { interruptible: true });
    await new Promise((r) => setTimeout(r, 300));
    process.emit("SIGINT", "SIGINT");
    const r = await pending;
    expect(r.interrupted).toBe(true);
    expect(r.stdout).toBe("partial\n");
    expect(r.ms).toBeLessThan(5000);
    expect(process.listenerCount("SIGINT")).toBe(before);
  });
});

describe("a finding that cites several line ranges", () => {
  it("keeps every range, so a later range in the diff counts as changed lines", () => {
    const text = "Rebinding races — `src/a.ts:70–73, 108–111`. Each binding makes a new flag.";
    expect(locations(text)).toEqual([
      { file: "src/a.ts", lineStart: 70, lineEnd: 73 },
      { file: "src/a.ts", lineStart: 108, lineEnd: 111 },
    ]);
    const changed = changedLines("+++ b/src/a.ts\n@@ -100,0 +105,8 @@\n");
    expect(diffPosition(locations(text), changed)).toBe("changed-lines");
  });
});

describe("files a Claude reviewer read", () => {
  it("include files whose lines a Grep showed, but not a bare list of file names", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { parseClaudeStream } = await import("../src/harness.ts");
    const ws = mkdtempSync(join(tmpdir(), "cvo-ws-"));
    mkdirSync(join(ws, "src"));
    for (const f of ["a.ts", "b.ts", "c.ts"]) writeFileSync(join(ws, "src", f), "x\n");
    const ev = (o: unknown) => JSON.stringify(o);
    const stream = [
      ev({ type: "assistant", message: { content: [{ type: "tool_use", id: "g1", name: "Grep", input: { pattern: "x", output_mode: "content", "-n": true } }] } }),
      ev({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "g1", content: "src/a.ts:12:  const x = 1\nsrc/b.ts:3:x()" }] } }),
      ev({ type: "assistant", message: { content: [{ type: "tool_use", id: "g2", name: "Grep", input: { pattern: "x" } }] } }),
      ev({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "g2", content: "Found 1 file\nsrc/c.ts" }] } }),
      ev({ type: "result", result: "done", usage: {} }),
    ].join("\n");
    const p = parseClaudeStream(stream, [], ws);
    expect(p.toolCalls.map((c) => c.files)).toEqual([["src/a.ts", "src/b.ts"], []]);
    const { grepFiles } = await import("../src/harness.ts");
    expect(grepFiles("src/c.ts-1-import x\nsrc/c.ts:2:x()\n--\nsrc/a.ts-9-y", ws)).toEqual(["src/c.ts", "src/a.ts"]);
    expect(grepFiles("218:export type { X }", ws, "./src/b.ts")).toEqual(["src/b.ts"]);
  });
});

describe("tokens by kind", () => {
  it("keeps Claude's uncached, cache-read and cache-write input apart", async () => {
    const { parseClaudeStream } = await import("../src/harness.ts");
    const stream = JSON.stringify({ type: "result", result: "ok", usage: { input_tokens: 10, cache_read_input_tokens: 300, cache_creation_input_tokens: 50, output_tokens: 7 } });
    expect(parseClaudeStream(stream, [], "/tmp").usage).toEqual({ input: 360, cachedInput: 300, cacheWrite: 50, output: 7, reasoning: 0 });
  });

  it("reads Codex's cache writes too", async () => {
    const { parseCodexStream } = await import("../src/harness.ts");
    const stream = JSON.stringify({ type: "turn.completed", usage: { input_tokens: 400, cached_input_tokens: 300, cache_write_input_tokens: 20, output_tokens: 9, reasoning_output_tokens: 3 } });
    expect(parseCodexStream(stream, [], "/tmp").usage).toEqual({ input: 400, cachedInput: 300, cacheWrite: 20, output: 9, reasoning: 3 });
  });
});
