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
    "id": "R2-F01",
    "text": "**Test gaps and side effects** (`packages/vite/src/node/__tests__/shortcuts.spec.ts`).\n   - It forces `enabled = true`, which opens a real readline on the test runner's `process.stdin`. That can conflict with Vitest's own stdin handling, such as watch-mode keys.\n   - It doesn't cover `server.restart()` (where item 1 happens), the help output (`h`) after merging, or the case where the caller's array is modified.\n   - The `enabled` parameter was added to the function only so the test could force shortcuts on. Leaving that knob in the internal signature is an awkward trade-off."
  },
  {
    "id": "R2-F05",
    "text": "**Old plugin shortcuts override updated ones after restart.** `packages/vite/src/node/shortcuts.ts:44–48` and `packages/vite/src/node/server/index.ts:1279–1281` — Register a shortcut through a plugin’s `configureServer` hook, change its action in the Vite config, and let Vite restart. Pressing the shortcut still executes the original action. The restart restores the previously merged shortcuts after the new plugin registers its shortcuts, giving stale actions priority over the updated ones."
  },
  {
    "id": "R2-F09",
    "text": "**The dev-server test leaks its readline interface.** `packages/vite/src/node/__tests__/shortcuts.spec.ts:8, 17–26, 66–68` — The test forces readline creation against real stdin without starting the dev server. `createServerCloseFn` skips HTTP server closure when the server has never listened (`server/index.ts:1082–1092`), so the close handler responsible for disposing of readline never runs."
  },
  {
    "id": "R2-F14",
    "text": "**`packages/vite/src/node/__tests__/shortcuts.spec.ts:8–11,65–67` — The dev server test leaks its readline interface.** `createServer()` returns a server that has not started listening. Its HTTP shutdown path skips `httpServer.close()` when it has never listened (`server/index.ts:1082–1092`), so the close event responsible for releasing the readline interface never fires. The test leaves a listener attached to `process.stdin`, potentially interfering with other tests."
  },
  {
    "id": "R2-F15",
    "text": "**The `actionRunning` guard resets when shortcuts are rebound** (`shortcuts.ts:70-101`). Each call has its own `actionRunning` flag, and rebinding swaps in a new handler whose flag is `false`.\n   - `restartServer` itself rebinds (index.ts:1281) while the `r` shortcut's action is still being awaited.\n   - A plugin can also call `bindCLIShortcuts` while an action is running.\n   - In both cases the \"one action at a time\" guard stops applying: a second action can start while the first is still running."
  },
  {
    "id": "R2-F18",
    "text": "**`packages/vite/src/node/shortcuts.ts:70–73,108–111` — Rebinding allows an in-progress shortcut to run concurrently with itself.** Bind a long-running asynchronous `x` action, invoke it, then bind an unrelated `y` shortcut before `x` finishes. Press `x` again. The merged listener has a fresh `actionRunning` flag, so a second execution starts while the first is still running."
  },
  {
    "id": "R2-F21",
    "text": "**`packages/vite/src/node/shortcuts.ts:103–111` — Plugin-provided shortcuts also stop working after restart, even when a fresh interface exists.** Register a shortcut in `configureServer`, start Vite, and press `r` + Enter. The replacement plugin creates its readline interface before the old server closes. Closing the old interface pauses the shared `process.stdin`. The subsequent bind reuses the replacement interface without resuming stdin, leaving it unable to receive keyboard input."
  },
  {
    "id": "R2-F22",
    "text": "**Rebinding bypasses the asynchronous action guard.** `packages/vite/src/node/shortcuts.ts:70–73, 108–111` — Each binding creates a fresh `actionRunning` flag. If another binding occurs while an asynchronous shortcut is executing, the replacement listener accepts further input immediately, allowing overlapping actions."
  }
]

Answer with JSON only, matching this shape: {"tags":[{"id":"F01","tag":"noise","evidence":"...","reason":"..."}]}. Tag every id exactly once.
