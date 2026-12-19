1. **After a dev-server restart, keyboard shortcuts stop working (unless a plugin binds its own).** See `packages/vite/src/node/shortcuts.ts:103-111` together with `packages/vite/src/node/server/index.ts:1249-1281`.
   - The PR stores the readline interface on `server._rl`, and the old HTTP server's `'close'` handler closes it (`shortcuts.ts:106`). But `_rl` is never reset to `undefined` afterwards.
   - During `restartServer`, `await server.close()` closes the old HTTP server, which fires `'close'` and closes `server._rl`.
   - `Object.assign(server, newServer)` doesn't overwrite `_rl`. The new server object literal (`server/index.ts:~775-777`) never sets an `_rl` key, so the old, closed interface stays on `server`.
   - `restartServer` then calls `bindCLIShortcuts(server, shortcutsOptions)` (`index.ts:1281`). Because `server._rl` is set, the `else` branch runs: it removes the `'line'` listeners and attaches `onInput` to the closed interface. No new interface is created, and closing readline has already paused `process.stdin`, so no input is read from then on.
   - Before this PR, every call created a fresh `readline.createInterface`, so shortcuts kept working after a restart.
   - It only works by accident when a plugin calls `server.bindCLIShortcuts` in `configureServer`. That call runs on `newServer` before the `Object.assign`, so a fresh `_rl` gets copied over.
   - **To reproduce:** in any project without such a plugin, run `vite` in a TTY. Press `r` + Enter to restart (you'll see "server restarted."). Then press `h` + Enter or `q` + Enter: nothing happens. Shortcuts are dead for the rest of the session.
   - The new spec doesn't catch this because it never restarts the server.
