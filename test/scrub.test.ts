import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { scrub, scrubFindings } from "../src/scrub.ts";

const FIXTURE = [
  "contact: jane.doe@example.com and ops+alerts@corp.example.org",
  `path: ${homedir()}/.codex/auth.json and /Users/someone/work and /home/dev/.ssh/id_ed25519`,
  "openai: sk" + "-proj-AbCdEf0123456789AbCdEf0123456789AbCd",
  "anthropic: sk" + "-ant-api03-AbCdEf0123456789-AbCdEf0123456789_xyz",
  "github: gh" + "p_AbCdEf0123456789AbCdEf0123456789AbCd and github_" + "pat_11AAAAAAA0123456789_abcdefghijABCDEFGHIJ",
  "slack: xox" + "b-123456789012-123456789012-AbCdEf0123456789AbCdEf01",
  "aws: AK" + "IAIOSFODNN7EXAMPLE",
  "header: Authorization: Bearer abc.DEF-123_456.ghiJKLmnop7890",
  "jwt: ey" + "JhbGciOiJIUzI1NiJ9.ey" + "JzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  'json: {"access_token":"Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0LzXcVbNm","refresh_token":"rt_9f8e7d6c5b4a39281706f5e4d3c2b1a0"}',
].join("\n");

const SECRETS = [
  "jane.doe@example.com",
  "ops+alerts@corp.example.org",
  homedir(),
  "/Users/someone",
  "/home/dev",
  "sk" + "-proj-AbCdEf0123456789",
  "sk" + "-ant-api03-AbCdEf",
  "gh" + "p_AbCdEf0123456789",
  "github_" + "pat_11AAAAAAA",
  "xox" + "b-123456789012",
  "AK" + "IAIOSFODNN7EXAMPLE",
  "abc.DEF-123_456.ghiJKLmnop7890",
  "ey" + "JhbGciOiJIUzI1NiJ9",
  "Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0LzXcVbNm",
  "rt_9f8e7d6c5b4a39281706f5e4d3c2b1a0",
];

describe("privacy scrub", () => {
  it("removes every e-mail, home path and token-like string from the fixture", () => {
    const out = scrub(FIXTURE);
    for (const s of SECRETS) expect(out, `survived: ${s}`).not.toContain(s);
    expect(scrubFindings(out)).toEqual([]);
  });

  it("keeps the things the data needs: git shas, package versions, code and line numbers", () => {
    const keep = [
      "commit 3765f7baea36234bf3816eeed38776d27bfd3649",
      "node_modules/.pnpm/@vitest+runner@4.0.14/x",
      "packages/vite/src/node/shortcuts.ts:103-111",
      "session 4140dbc4-e3bf-404b-841d-d3806ad9e2f1",
      "cvo-runner@example.invalid",
      "~/.cache/cvo/ws/vite-21103",
    ];
    for (const k of keep) expect(scrub(k)).toBe(k);
  });

  it("finds what a scrub missed", () => {
    expect(scrubFindings("mail me at someone@example.com")).toHaveLength(1);
  });
});
