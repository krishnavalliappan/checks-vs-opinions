I found four problems in this PR. The most serious is #1: after a dev-server restart, keyboard shortcuts stop working.

1. **Shortcuts stop working after a dev-server restart** (`packages/vite/src/node/shortcuts.ts:103-111`, together with `packages/vite/src/node/server/index.ts:1249-1281`).
   - The readline interface is closed when the old HTTP server closes (`server.httpServer.on('close', () => rl.close())`), but `server._rl` is never reset to `undefined`.
   - During `restartServer`, `await server.close()` fires that handler, so the interface is closed.
   - `Object.assign(server, newServer)` doesn't overwrite `_rl`, because the new server object has no `_rl` property (only `_shortcutsOptions: undefined` at `server/index.ts:777`). So `server._rl` still points to the closed interface.
   - When `bindCLIShortcuts(server, shortcutsOptions)` runs after the restart, it sees `server._rl` is set and takes the `else` branch. It reattaches the `line` listener to a closed interface that will never emit again.
   - Before this PR, a new interface was created on every bind, so this worked. Now, after pressing `r` (or any restart), every shortcut is dead, including `h` and `q`.
   - The close handler should clear `server._rl`, or the code should check whether the interface is closed. Either way, a restart test is missing.

2. **The caller's `customShortcuts` array is mutated** (`shortcuts.ts:39-48`).
   - `customShortcuts` is the same array object as `opts.customShortcuts`, not a copy. The merge loop then `push`es earlier shortcuts into it.
   - So a plugin's (or the CLI's) array silently picks up other callers' shortcuts. If that array is reused, for example by passing it to `bindCLIShortcuts` again, entries pile up.
   - That array is also stored as `server._shortcutsOptions.customShortcuts`, so the stored state and the user's object are aliased. This continues the existing problem where `restartServer` mutates `shortcutsOptions.print`.

3. **`removeAllListeners('line')` removes other code's listeners** (`shortcuts.ts:108`).
   - It removes every `line` listener on the shared interface, not just the one this function added earlier.
   - The PR's own test reaches into `server._rl`, which shows other code can access this object. Any listener it attaches would be dropped on the next bind.
   - Keeping a reference to the previous `onInput` and removing only that would be safer.

4. **The `actionRunning` guard doesn't survive a rebind** (`shortcuts.ts:70-101`).
   - Each call makes a new closure with `actionRunning = false`. If shortcuts are rebound while an action is still running (for example the `r` restart action, which calls `bindCLIShortcuts` from inside `restartServer`, or a plugin rebinding during an async action), the new listener accepts input right away.
   - This allows overlapping actions, such as a second restart while the first is still in progress, which the old design avoided only by accident.

**Test gaps** (`packages/vite/src/node/__tests__/shortcuts.spec.ts`):
- Only repeated binding on a live server is covered. Nothing covers the restart path from #1 or the mutation from #2.
- `preview()` binds the default port, which could clash with other tests or processes.
