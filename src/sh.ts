import { spawn } from "node:child_process";

export interface RunResult {
  code: number;
  timedOut?: boolean;
  interrupted?: boolean;
  stdout: string;
  stderr: string;
  ms: number;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs?: number;
  echo?: boolean;
  /** Filled with the time (ms after start) each stdout line arrived, for per-step timing. */
  lineTimes?: number[];
  /** On Ctrl-C or SIGTERM, stop the child and return what it wrote so far instead of dying with it. */
  interruptible?: boolean;
}

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const start = Date.now();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let interrupted = false;
    const onSignal = () => {
      interrupted = true;
      child.kill("SIGINT");
    };
    if (opts.interruptible) for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, onSignal);
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
        }, opts.timeoutMs)
      : undefined;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (opts.lineTimes) {
        const now = Date.now() - start;
        for (const c of chunk) if (c === "\n") opts.lineTimes.push(now);
      }
      stdout += chunk;
      if (opts.echo) process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (opts.echo) process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      for (const s of ["SIGINT", "SIGTERM"] as const) process.off(s, onSignal);
      resolvePromise({ code: code ?? 1, timedOut, interrupted, stdout, stderr, ms: Date.now() - start });
    });
    child.stdin.end(opts.input ?? "");
  });
}

export async function git(cwd: string, args: string[]): Promise<string> {
  const r = await run("git", args, { cwd });
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.trim()}`);
  return r.stdout;
}

export async function which(cmd: string): Promise<string | undefined> {
  const r = await run("sh", ["-c", `command -v ${cmd}`]);
  return r.code === 0 ? r.stdout.trim() : undefined;
}

export function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replaceAll("'", "'\\''") + "'";
}
