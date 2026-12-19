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
    "id": "F02",
    "text": "**Shortcuts stop working after a dev-server restart** (`packages/vite/src/node/shortcuts.ts:103-111`, together with `packages/vite/src/node/server/index.ts:1249-1281`).\n   - The readline interface is closed when the old HTTP server closes (`server.httpServer.on('close', () => rl.close())`), but `server._rl` is never reset to `undefined`.\n   - During `restartServer`, `await server.close()` fires that handler, so the interface is closed.\n   - `Object.assign(server, newServer)` doesn't overwrite `_rl`, because the new server object has no `_rl` property (only `_shortcutsOptions: undefined` at `server/index.ts:777`). So `server._rl` still points to the closed interface.\n   - When `bindCLIShortcuts(server, shortcutsOptions)` runs after the restart, it sees `server._rl` is set and takes the `else` branch. It reattaches the `line` listener to a closed interface that will never emit again.\n   - Before this PR, a new interface was created on every bind, so this worked. Now, after pressing `r` (or any restart), every shortcut is dead, including `h` and `q`.\n   - The close handler should clear `server._rl`, or the code should check whether the interface is closed. Either way, a restart test is missing."
  },
  {
    "id": "F03",
    "text": "**The `actionRunning` guard doesn't survive a rebind** (`shortcuts.ts:70-101`).\n   - Each call makes a new closure with `actionRunning = false`. If shortcuts are rebound while an action is still running (for example the `r` restart action, which calls `bindCLIShortcuts` from inside `restartServer`, or a plugin rebinding during an async action), the new listener accepts input right away.\n   - This allows overlapping actions, such as a second restart while the first is still in progress, which the old design avoided only by accident."
  },
  {
    "id": "F04",
    "text": "**Dev server shortcuts stop working after a restart.** `packages/vite/src/node/shortcuts.ts:103–111` — Start Vite normally, press `r` + Enter, wait for the restart, then press `h` + Enter. Nothing happens. Closing the old HTTP server closes `_rl`, but `Object.assign(server, newServer)` in `server/index.ts:1255` preserves the closed interface because the new server has no `_rl` property. Rebinding attaches the listener to that closed interface."
  },
  {
    "id": "F05",
    "text": "**Dev server shortcuts stop working after a restart** — `packages/vite/src/node/shortcuts.ts:103–111`. Start Vite in a terminal without plugins registering shortcuts, press `r` + Enter, wait for the restart, then press `h` + Enter. No help appears. Closing the old server closes its readline interface, but `Object.assign` in `server/index.ts:1255` retains the old `_rl` because the new server has no `_rl` property. Rebinding attaches the listener to the closed interface."
  },
  {
    "id": "F06",
    "text": "**Restarting can restore obsolete plugin shortcuts** — `packages/vite/src/node/shortcuts.ts:44–52`. The dev server saves the previously merged options before restarting and reapplies them after the new plugins register their shortcuts (`server/index.ts:1219,1281`). Because the incoming options take priority, old plugin callbacks override freshly registered callbacks, and shortcuts belonging to removed plugins survive the restart."
  },
  {
    "id": "F07",
    "text": "**Rebinding allows an already-running shortcut to execute concurrently.** `packages/vite/src/node/shortcuts.ts:70–73,108–111` — Bind an asynchronous `x` action, invoke it, and bind an additional `y` shortcut while `x` is pending. Press `x` again before the first invocation finishes. The merged handler starts a second invocation because rebinding replaces the listener with one whose `actionRunning` flag is initially false."
  },
  {
    "id": "F08",
    "text": "**Dev server shortcuts stop working after a restart** — `packages/vite/src/node/shortcuts.ts:103–111`. Closing the old HTTP server closes `_rl`, but the reference remains. The replacement server does not initialize `_rl`, so `Object.assign` in `server/index.ts:1255` preserves the closed interface. Rebinding attaches a listener to that closed interface, leaving all shortcuts unresponsive after pressing `r` or triggering a configuration reload."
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
    "id": "F11",
    "text": "**Old plugin shortcuts override updated shortcuts after a restart** — `packages/vite/src/node/shortcuts.ts:44–53`. Register a custom shortcut through a plugin’s `configureServer` hook, change its action in the Vite config, and let Vite restart. Pressing the shortcut still runs the original action. The restart restores the previous options at `server/index.ts:1281`, and the merge gives those stale shortcuts priority over the freshly registered ones."
  },
  {
    "id": "F12",
    "text": "**The dev server test leaks its readline interface** — `packages/vite/src/node/__tests__/shortcuts.spec.ts:8,66–67`. The test creates a dev server without calling `listen()`. Its HTTP close helper skips closing an unstarted server (`server/index.ts:1082–1092`), so the HTTP `close` event responsible for closing readline never fires. The interface can remain attached to process stdin after the test finishes."
  },
  {
    "id": "F13",
    "text": "**After a dev-server restart, keyboard shortcuts stop working (unless a plugin binds its own).** See `packages/vite/src/node/shortcuts.ts:103-111` together with `packages/vite/src/node/server/index.ts:1249-1281`.\n   - The PR stores the readline interface on `server._rl`, and the old HTTP server's `'close'` handler closes it (`shortcuts.ts:106`). But `_rl` is never reset to `undefined` afterwards.\n   - During `restartServer`, `await server.close()` closes the old HTTP server, which fires `'close'` and closes `server._rl`.\n   - `Object.assign(server, newServer)` doesn't overwrite `_rl`. The new server object literal (`server/index.ts:~775-777`) never sets an `_rl` key, so the old, closed interface stays on `server`.\n   - `restartServer` then calls `bindCLIShortcuts(server, shortcutsOptions)` (`index.ts:1281`). Because `server._rl` is set, the `else` branch runs: it removes the `'line'` listeners and attaches `onInput` to the closed interface. No new interface is created, and closing readline has already paused `process.stdin`, so no input is read from then on.\n   - Before this PR, every call created a fresh `readline.createInterface`, so shortcuts kept working after a restart.\n   - It only works by accident when a plugin calls `server.bindCLIShortcuts` in `configureServer`. That call runs on `newServer` before the `Object.assign`, so a fresh `_rl` gets copied over.\n   - **To reproduce:** in any project without such a plugin, run `vite` in a TTY. Press `r` + Enter to restart (you'll see \"server restarted.\"). Then press `h` + Enter or `q` + Enter: nothing happens. Shortcuts are dead for the rest of the session.\n   - The new spec doesn't catch this because it never restarts the server."
  },
  {
    "id": "F14",
    "text": "**Merging mutates the caller’s shortcut array and leaks shortcuts between servers** — `packages/vite/src/node/shortcuts.ts:39–46`. Register `x` on one server, then bind an options object containing only `y`. Reuse that options object on another server. The second server unexpectedly registers `x` too, because the merge pushed the first server’s shortcuts directly into the caller’s array."
  },
  {
    "id": "F15",
    "text": "**Reloading a plugin can restore its obsolete shortcut handlers.** `packages/vite/src/node/shortcuts.ts:44–52` — Register `x` through `configureServer` with an action that prints `A`. Change the plugin to print `B` and let Vite restart. Dispatch `x` on the new readline interface as the added test does. It still prints `A`. The restart rebinds the previously merged options at `server/index.ts:1281`, giving the old handler priority over the newly registered one."
  },
  {
    "id": "F16",
    "text": "**High — CLI shortcuts stop working after a dev server restart.** `packages/vite/src/node/shortcuts.ts:103–111` closes the readline interface but leaves `server._rl` populated. During restart, `Object.assign(server, newServer)` in `server/index.ts:1255` preserves that property when the new server hasn't bound shortcuts. Rebinding then attaches the listener to the closed interface, leaving even built-in shortcuts like `h`, `r`, and `q` unresponsive."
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
  },
  {
    "id": "F20",
    "text": "**The regression test does not detect duplicate readline interfaces** — `packages/vite/src/node/__tests__/shortcuts.spec.ts:41–57`. The test emits directly on the current `server._rl`. An implementation that creates a second interface and leaves the original attached to stdin could still pass, even though real terminal input would invoke both handlers."
  },
  {
    "id": "F21",
    "text": "**High — Restarting can restore stale plugin shortcuts over newly registered ones.** `packages/vite/src/node/shortcuts.ts:44–52` stores all merged shortcuts. On restart, `server/index.ts:1279–1281` rebinds those saved shortcuts after the new plugins have registered theirs. Because incoming shortcuts take priority, old plugin callbacks override updated callbacks for the same keys, and shortcuts belonging to removed plugins remain available."
  }
]

Answer with JSON only, matching this shape: {"tags":[{"id":"F01","tag":"noise","evidence":"...","reason":"..."}]}. Tag every id exactly once.
