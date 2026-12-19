I found five problems in this PR. The first one breaks shortcuts after any dev-server restart.

1. **Shortcuts stop working after a dev-server restart** (`packages/vite/src/node/shortcuts.ts:103-111`, `packages/vite/src/node/server/index.ts:1249-1281`).
   - The readline interface is now created only once and stored on `server._rl`. A close listener is attached to the *current* `httpServer` (line 106).
   - On restart, `restartServer` calls `server.close()` (index.ts:1249). That closes the old `httpServer`, which fires the listener and calls `rl.close()`.
   - Next, `Object.assign(server, newServer)` (index.ts:1255) runs. The server object literal (index.ts:775-777) never sets `_rl`, so the old, closed interface stays on `server._rl`.
   - The rebind at index.ts:1281 then takes the `else` branch. It removes the `line` listeners and attaches `onInput` to a closed readline, which never emits again.
   - Result: after the first `r + enter` or config-file change, every shortcut stops working. The new `httpServer` also never gets a close listener.
   - The new test doesn't cover restart, so it misses this.

2. **The caller's array is modified** (`shortcuts.ts:39-47`). `customShortcuts` is the same array as `opts.customShortcuts`, not a copy, so earlier shortcuts are pushed into the caller's own array. For example, the array built in `cli.ts:275`, or any array a plugin reuses or passes again, grows with each call. Passing the same array twice works only by accident.

3. **Every `line` listener on the interface is removed** (`shortcuts.ts:108`). `server._rl.removeAllListeners('line')` also drops listeners that weren't added by `bindCLIShortcuts`. It would be safer to keep a reference to the previous `onInput` and remove only that one.

4. **The `actionRunning` guard resets when shortcuts are rebound** (`shortcuts.ts:70-101`). Each call has its own `actionRunning` flag, and rebinding swaps in a new handler whose flag is `false`.
   - `restartServer` itself rebinds (index.ts:1281) while the `r` shortcut's action is still being awaited.
   - A plugin can also call `bindCLIShortcuts` while an action is running.
   - In both cases the "one action at a time" guard stops applying: a second action can start while the first is still running.

5. **Test gaps and side effects** (`packages/vite/src/node/__tests__/shortcuts.spec.ts`).
   - It forces `enabled = true`, which opens a real readline on the test runner's `process.stdin`. That can conflict with Vitest's own stdin handling, such as watch-mode keys.
   - It doesn't cover `server.restart()` (where item 1 happens), the help output (`h`) after merging, or the case where the caller's array is modified.
   - The `enabled` parameter was added to the function only so the test could force shortcuts on. Leaving that knob in the internal signature is an awkward trade-off.
