You are tagging findings from AI code reviews for a research study. Work blind: you do not know which model wrote which finding, and you must not guess.

The reviews looked at pull request vitejs/vite#21103 ("fix: allow multiple `bindCLIShortcuts` calls with shortcut merging"). The working directory holds the code as of that pull request (read-only); you may read it to check a finding.

The known bug in this pull request, found later by the maintainers:
<<<
After the dev server restarts (press r, or edit the config), the keyboard shortcuts (h, r, q and custom ones) stop working, because the restarted server keeps the old, closed readline interface instead of binding a new one.
>>>

Tag every finding with exactly one tag. The examples below are for a made-up bug, "after a user logs out and logs in again, the cart badge shows 0 items":
- caught: the finding names the behaviour that breaks for the known bug. Example: "after logging in again the badge keeps the old store subscription, so it shows 0".
- partial: the finding points at the right code or cause of the known bug but does not name the behaviour that breaks, or names it only for a scenario that cannot happen. Example: "unsubscribe() is never called on logout", with no word on what the user sees.
- real: a different problem that breaks behaviour, and you can confirm it from the code. Example: "the new formatter drops the currency sign, so prices show without $".
- plausible: might break behaviour, but it depends on conditions you cannot confirm or rule out from the code. Example: "if two tabs log out at the same time, both clear the cart".
- noise: anything else: style, naming, docs, tests to add, polish, hardening for unlikely cases, restating the change, or a claim the code shows is wrong. Example: "rename cartCount to itemCount".

For each finding give "evidence": a short quote copied exactly, word for word, from that finding's text, that justifies your tag. Give "reason": one short sentence.

Findings (JSON array of {id, text}):
[
  {
    "id": "F01",
    "text": "**Merging mutates the caller’s shortcut array and leaks shortcuts between servers.** `packages/vite/src/node/shortcuts.ts:39–46` — Bind `x` on one server, then bind a reusable options object containing only `y`. Close that server and reuse those options on another server. The second server unexpectedly exposes `x` because the merge pushed it into the caller’s array."
  },
  {
    "id": "F03",
    "text": "**The `actionRunning` guard doesn't survive a rebind** (`shortcuts.ts:70-101`).\n   - Each call makes a new closure with `actionRunning = false`. If shortcuts are rebound while an action is still running (for example the `r` restart action, which calls `bindCLIShortcuts` from inside `restartServer`, or a plugin rebinding during an async action), the new listener accepts input right away.\n   - This allows overlapping actions, such as a second restart while the first is still in progress, which the old design avoided only by accident."
  },
  {
    "id": "F07",
    "text": "**Rebinding allows an already-running shortcut to execute concurrently.** `packages/vite/src/node/shortcuts.ts:70–73,108–111` — Bind an asynchronous `x` action, invoke it, and bind an additional `y` shortcut while `x` is pending. Press `x` again before the first invocation finishes. The merged handler starts a second invocation because rebinding replaces the listener with one whose `actionRunning` flag is initially false."
  },
  {
    "id": "F09",
    "text": "**Rebinding bypasses the running-action guard** — `packages/vite/src/node/shortcuts.ts:70–73,108–111`. Each binding creates a fresh `actionRunning` flag. If a plugin registers shortcuts while an asynchronous action is still running, the replacement listener accepts another action immediately, allowing overlapping executions."
  },
  {
    "id": "F10",
    "text": "**The caller's `customShortcuts` array is mutated** (`shortcuts.ts:39-48`).\n   - `customShortcuts` is the same array object as `opts.customShortcuts`, not a copy. The merge loop then `push`es earlier shortcuts into it.\n   - So a plugin's (or the CLI's) array silently picks up other callers' shortcuts. If that array is reused, for example by passing it to `bindCLIShortcuts` again, entries pile up.\n   - That array is also stored as `server._shortcutsOptions.customShortcuts`, so the stored state and the user's object are aliased. This continues the existing problem where `restartServer` mutates `shortcutsOptions.print`."
  },
  {
    "id": "F12",
    "text": "**The dev server test leaks its readline interface** — `packages/vite/src/node/__tests__/shortcuts.spec.ts:8,66–67`. The test creates a dev server without calling `listen()`. Its HTTP close helper skips closing an unstarted server (`server/index.ts:1082–1092`), so the HTTP `close` event responsible for closing readline never fires. The interface can remain attached to process stdin after the test finishes."
  },
  {
    "id": "F14",
    "text": "**Merging mutates the caller’s shortcut array and leaks shortcuts between servers** — `packages/vite/src/node/shortcuts.ts:39–46`. Register `x` on one server, then bind an options object containing only `y`. Reuse that options object on another server. The second server unexpectedly registers `x` too, because the merge pushed the first server’s shortcuts directly into the caller’s array."
  },
  {
    "id": "F17",
    "text": "**`removeAllListeners('line')` removes other code's listeners** (`shortcuts.ts:108`).\n   - It removes every `line` listener on the shared interface, not just the one this function added earlier.\n   - The PR's own test reaches into `server._rl`, which shows other code can access this object. Any listener it attaches would be dropped on the next bind.\n   - Keeping a reference to the previous `onInput` and removing only that would be safer."
  },
  {
    "id": "F18",
    "text": "**Merging mutates the caller’s shortcut array** — `packages/vite/src/node/shortcuts.ts:39–46`. `customShortcuts` references the array supplied by the caller. Appending existing shortcuts modifies that array, so reusing the same options on another server can unintentionally register shortcuts from the first server. A frozen array also causes binding to throw."
  },
  {
    "id": "F19",
    "text": "**Medium — Merging mutates the caller's shortcut array.** `packages/vite/src/node/shortcuts.ts:39–46` uses `opts.customShortcuts` directly and pushes previously registered shortcuts into it. Reusing the same options across servers can leak shortcuts and their callbacks between servers. A frozen array also causes binding to throw when an earlier shortcut needs to be appended."
  }
]

Answer with JSON only, matching this shape: {"tags":[{"id":"F01","tag":"noise","evidence":"...","reason":"..."}]}. Tag every id exactly once.
