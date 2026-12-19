import { appendFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g;
const HOME_PATH = /\/(?:Users|home)\/[^/\s"'`:;,)]+/g;
const TOKENS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
];
const BEARER = /\b([Bb]earer\s+)[A-Za-z0-9._~+/=-]{8,}/g;
const SECRET_KEY = /(\\*"[\w-]*(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|signature|encrypted_content)[\w-]*\\*"\s*:\s*\\*")([^"\\]{6,})(?=\\*")/gi;
const LONG_RANDOM = /[A-Za-z0-9_-]{32,}/g;

function looksRandom(s: string): boolean {
  return /[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s) && !/^[0-9a-f-]+$/i.test(s) && !/^[A-Za-z]+(?:[_-][A-Za-z0-9]+)*$/.test(s) && !/^[a-z]+(?:[A-Z0-9][a-z0-9]*)+$/.test(s);
}

/**
 * Removes personal data and secrets before anything is written: e-mail addresses,
 * home folders (the user's and any /Users/<name> or /home/<name>), API keys and
 * other token-like strings, and values under secret-looking JSON keys.
 */
export function scrub(text: string): string {
  let out = text.replaceAll(homedir(), "~").replace(HOME_PATH, "~");
  out = out.replace(EMAIL, (m) => (m.endsWith("example.invalid") ? m : "<email>"));
  out = out.replace(SECRET_KEY, (_m, k: string) => `${k}<redacted>`);
  out = out.replace(BEARER, (_m, p: string) => `${p}<token>`);
  for (const re of TOKENS) out = out.replace(re, "<token>");
  out = out.replace(LONG_RANDOM, (m) => (looksRandom(m) ? "<token>" : m));
  return out;
}

/** Everything in the text that still looks like an e-mail, a home path or a token. Empty means clean. */
export function scrubFindings(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(EMAIL)) if (!m[0].endsWith("example.invalid")) hits.push(m[0]);
  for (const m of text.matchAll(HOME_PATH)) hits.push(m[0]);
  if (text.includes(homedir())) hits.push(homedir());
  for (const re of TOKENS) for (const m of text.matchAll(re)) hits.push(m[0]);
  for (const m of text.matchAll(BEARER)) hits.push(m[0]);
  for (const m of text.matchAll(SECRET_KEY)) if (!/<redacted>|<token>/.test(m[2] ?? "")) hits.push(m[0]);
  for (const m of text.matchAll(LONG_RANDOM)) if (looksRandom(m[0])) hits.push(m[0]);
  return hits;
}

/** Writes a results file, scrubbed. Every file under results/ goes through this or scrub(). */
export function writeScrubbed(file: string, text: string): void {
  writeFileSync(file, scrub(text));
}

export function appendScrubbed(file: string, text: string): void {
  appendFileSync(file, scrub(text));
}
