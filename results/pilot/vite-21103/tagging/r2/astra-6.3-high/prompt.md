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
    "id": "R2-F02",
    "text": "**Dev server shortcuts stop working after restart.** `packages/vite/src/node/shortcuts.ts:103–108` — Start Vite normally, press `r` + Enter, wait for the restart, then press `h` + Enter. No help appears. Closing the old HTTP server closes `_rl`, but `Object.assign(server, newServer)` in `server/index.ts:1255` retains the closed interface because the new server has no `_rl` property. Rebinding attaches the listener to that closed interface."
  },
  {
    "id": "R2-F03",
    "text": "**Every `line` listener on the interface is removed** (`shortcuts.ts:108`). `server._rl.removeAllListeners('line')` also drops listeners that weren't added by `bindCLIShortcuts`. It would be safer to keep a reference to the previous `onInput` and remove only that one."
  },
  {
    "id": "R2-F04",
    "text": "**Shortcuts stop working after any dev-server restart** (`packages/vite/src/node/shortcuts.ts:103-111`, together with `packages/vite/src/node/server/index.ts:1249-1281`).\n   - **Cause:** `restartServer` calls `server.close()`. That closes the old `httpServer`, and the PR's `'close'` handler then closes the readline interface. Next, `Object.assign(server, newServer)` runs. The new server object never sets an `_rl` property (the object literal around line 777 initialises `_shortcutsOptions` but not `_rl`), so `server._rl` still points at the old, closed interface.\n   - **Effect:** When `restartServer` calls `bindCLIShortcuts(server, shortcutsOptions)` again, `server._rl` is set, so the code takes the `else` branch. It removes the listeners and attaches the new `'line'` handler to the closed interface. No new interface is created. A closed readline interface does not emit `'line'`, so every shortcut stops responding. Before this PR, a fresh interface was created on every bind, so this worked.\n   - **Repro:** Run `vite` in a TTY. Press `r` + Enter, or edit `vite.config.*` to trigger a restart. Afterwards, `h` + Enter, `o` + Enter, `q` + Enter and the rest do nothing. The new test never restarts the server, so it doesn't catch this."
  },
  {
    "id": "R2-F05",
    "text": "**Old plugin shortcuts override updated ones after restart.** `packages/vite/src/node/shortcuts.ts:44–48` and `packages/vite/src/node/server/index.ts:1279–1281` — Register a shortcut through a plugin’s `configureServer` hook, change its action in the Vite config, and let Vite restart. Pressing the shortcut still executes the original action. The restart restores the previously merged shortcuts after the new plugin registers its shortcuts, giving stale actions priority over the updated ones."
  },
  {
    "id": "R2-F06",
    "text": "**`packages/vite/src/node/shortcuts.ts:44–48` — Restarting restores stale plugin actions over newly registered ones.** Register a plugin shortcut that prints “old”, change its action in the config to print “new”, and let Vite restart. Resume stdin after the restart and invoke the shortcut. It prints “old”. `server/index.ts:1279–1281` rebinds the saved merged shortcuts after the new plugin hooks have run, giving the previous plugin action priority over its replacement."
  },
  {
    "id": "R2-F07",
    "text": "**`packages/vite/src/node/shortcuts.ts:103–111` — All shortcuts stop working after a normal dev server restart.** Start Vite in a terminal without plugins, press `r` + Enter, wait for the restart, then press `h` + Enter. Nothing happens. Closing the old HTTP server closes `_rl`, but `Object.assign` in `server/index.ts:1255` retains that closed interface because the replacement server has no `_rl` property. Rebinding attaches the listener to the closed interface."
  },
  {
    "id": "R2-F08",
    "text": "**The caller's `customShortcuts` array is changed in place** (`packages/vite/src/node/shortcuts.ts:39-48`).\n   - **Cause:** `customShortcuts` is the same array object as `opts.customShortcuts`, not a copy. The merge loop then `push`es the earlier shortcuts into it, so the array the caller passed in is modified. That same array is then stored in `server._shortcutsOptions`.\n   - **Repro:** A plugin keeps a module-level `const myShortcuts = [{ key: 'x', … }]`. It calls `server.bindCLIShortcuts({ customShortcuts: myShortcuts })` on a server that already has bindings, for example from the CLI or another plugin. After the call, `myShortcuts` also contains the other bindings' entries.\n   - **Effect:** If the plugin reuses that array, for example on a preview server or another dev server, the other server gets the first server's shortcuts. Those actions are bound to the wrong server. The `h` listing for that server also shows the extra entries."
  },
  {
    "id": "R2-F09",
    "text": "**The dev-server test leaks its readline interface.** `packages/vite/src/node/__tests__/shortcuts.spec.ts:8, 17–26, 66–68` — The test forces readline creation against real stdin without starting the dev server. `createServerCloseFn` skips HTTP server closure when the server has never listened (`server/index.ts:1082–1092`), so the close handler responsible for disposing of readline never runs."
  },
  {
    "id": "R2-F10",
    "text": "**`packages/vite/src/node/shortcuts.ts:44–53` — Restarting can restore stale plugin shortcuts.** `restartServer` saves the merged shortcuts before recreating plugins and reapplies them afterward (`server/index.ts:1219,1279–1281`). Since the reapplied shortcuts take priority, old plugin actions override newly registered actions for the same keys, and shortcuts from removed plugins remain available."
  },
  {
    "id": "R2-F11",
    "text": "**`packages/vite/src/node/shortcuts.ts:39–46` — Merging mutates the caller’s shortcut array and can undo later overrides.** Bind an original `x` action, then bind `y` using a reusable array. Override `x` with a new action, then bind the same `y` array again. Pressing `x` now invokes the original action because the first merge appended it to the caller’s array."
  },
  {
    "id": "R2-F12",
    "text": "**The tests do not verify that duplicate readline interfaces are prevented.** `packages/vite/src/node/__tests__/shortcuts.spec.ts:41–57` — Every simulated input is emitted exclusively on the current `server._rl`. An implementation that creates a new interface on every binding while leaving previous interfaces listening to stdin could pass these tests, despite reproducing the original duplication problem."
  },
  {
    "id": "R2-F13",
    "text": "**Dev-server restarts break CLI shortcuts.** `packages/vite/src/node/shortcuts.ts:103–111` — Closing the old HTTP server closes `_rl` without clearing it. During restart, `Object.assign(server, newServer)` (`server/index.ts:1255`) retains that property because the new server does not initialize `_rl`. Rebinding consequently attaches a listener to a closed readline interface. After pressing `r` or triggering a configuration restart, shortcuts stop responding."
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
    "id": "R2-F16",
    "text": "**Plugin shortcuts can retain stale actions after restart.** `packages/vite/src/node/shortcuts.ts:44–53` — `restartServer` saves the previous merged shortcuts and reapplies them after the new plugins register theirs (`server/index.ts:1219, 1279–1281`). The merge gives those saved shortcuts priority, overriding freshly registered actions with old closures and retaining shortcuts from removed plugins."
  },
  {
    "id": "R2-F17",
    "text": "**Shortcuts stop working after a dev-server restart** (`packages/vite/src/node/shortcuts.ts:103-111`, `packages/vite/src/node/server/index.ts:1249-1281`).\n   - The readline interface is now created only once and stored on `server._rl`. A close listener is attached to the *current* `httpServer` (line 106).\n   - On restart, `restartServer` calls `server.close()` (index.ts:1249). That closes the old `httpServer`, which fires the listener and calls `rl.close()`.\n   - Next, `Object.assign(server, newServer)` (index.ts:1255) runs. The server object literal (index.ts:775-777) never sets `_rl`, so the old, closed interface stays on `server._rl`.\n   - The rebind at index.ts:1281 then takes the `else` branch. It removes the `line` listeners and attaches `onInput` to a closed readline, which never emits again.\n   - Result: after the first `r + enter` or config-file change, every shortcut stops working. The new `httpServer` also never gets a close listener.\n   - The new test doesn't cover restart, so it misses this."
  },
  {
    "id": "R2-F18",
    "text": "**`packages/vite/src/node/shortcuts.ts:70–73,108–111` — Rebinding allows an in-progress shortcut to run concurrently with itself.** Bind a long-running asynchronous `x` action, invoke it, then bind an unrelated `y` shortcut before `x` finishes. Press `x` again. The merged listener has a fresh `actionRunning` flag, so a second execution starts while the first is still running."
  },
  {
    "id": "R2-F19",
    "text": "**The caller's array is modified** (`shortcuts.ts:39-47`). `customShortcuts` is the same array as `opts.customShortcuts`, not a copy, so earlier shortcuts are pushed into the caller's own array. For example, the array built in `cli.ts:275`, or any array a plugin reuses or passes again, grows with each call. Passing the same array twice works only by accident."
  },
  {
    "id": "R2-F20",
    "text": "**`packages/vite/src/node/shortcuts.ts:103–108` — CLI shortcuts stop working after a dev server restart.** The HTTP server’s close handler closes `_rl` without clearing it. During restart, `Object.assign(server, newServer)` in `server/index.ts:1255` preserves the closed interface because the new server does not initialize `_rl`. Rebinding then attaches the input handler to the closed interface, so subsequent keyboard shortcuts no longer work."
  },
  {
    "id": "R2-F21",
    "text": "**`packages/vite/src/node/shortcuts.ts:103–111` — Plugin-provided shortcuts also stop working after restart, even when a fresh interface exists.** Register a shortcut in `configureServer`, start Vite, and press `r` + Enter. The replacement plugin creates its readline interface before the old server closes. Closing the old interface pauses the shared `process.stdin`. The subsequent bind reuses the replacement interface without resuming stdin, leaving it unable to receive keyboard input."
  },
  {
    "id": "R2-F22",
    "text": "**Rebinding bypasses the asynchronous action guard.** `packages/vite/src/node/shortcuts.ts:70–73, 108–111` — Each binding creates a fresh `actionRunning` flag. If another binding occurs while an asynchronous shortcut is executing, the replacement listener accepts further input immediately, allowing overlapping actions."
  },
  {
    "id": "R2-F23",
    "text": "**Merging mutates the caller’s shortcut array and leaks shortcuts between servers.** `packages/vite/src/node/shortcuts.ts:39–46` — Bind shortcut `x` on server A, then bind an options object containing only `y` on server A. Reuse that options object on server B. Server B unexpectedly receives `x` as well because the merge pushes server A’s existing shortcuts directly into the caller’s array."
  },
  {
    "id": "R2-F24",
    "text": "**Merging mutates the caller’s shortcut array.** `packages/vite/src/node/shortcuts.ts:39–46` — `customShortcuts` references the supplied array directly, and `push` adds previously registered shortcuts to it. Reusing that array across servers can unintentionally transfer one server’s shortcuts to another. A frozen array also causes binding to throw when merging."
  },
  {
    "id": "R2-F25",
    "text": "**`packages/vite/src/node/shortcuts.ts:39–46` — Merging mutates the caller’s shortcut array.** `customShortcuts` directly references `opts.customShortcuts`, so `push` adds previous registrations to the caller’s array. Reusing that array across servers can unintentionally register shortcuts belonging to another server, and a frozen array causes binding to throw."
  }
]

Answer with JSON only, matching this shape: {"tags":[{"id":"F01","tag":"noise","evidence":"...","reason":"..."}]}. Tag every id exactly once.
