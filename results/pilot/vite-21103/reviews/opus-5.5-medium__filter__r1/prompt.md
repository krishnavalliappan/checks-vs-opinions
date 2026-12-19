PR DAY: today is 2025-11-10, the day pull request vitejs/vite#21103 was opened. Review it as it stands on that day. You cannot see anything that happened later: no later commits, issues, fixes, releases or discussion. Do not write code, and do not suggest commits or patches.
The repository is checked out read-only in your working directory. The pull request is the last commit (HEAD). HEAD~1 is the code before the pull request. You may read any file in the working directory. The full diff is below.

Pull request title: fix: allow multiple `bindCLIShortcuts` calls with shortcut merging

Pull request description:
<<<
Fixes #15781.
Closes #15881.

This fixes an issue where calling `bindCLIShortcuts()` multiple times would create duplicate readline instances and lose custom shortcuts from previous calls. This is useful for plugins adding their own shortcuts while Vite CLI continues to print the help message.

Now when you bind shortcuts multiple times, they are properly merged, with new custom shortcuts taking priority:

```ts
server.bindCLIShortcuts({
  customShortcuts: [
    { key: 's', description: 'My shortcut', action: () => console.log('foo') },
    { key: 'g', description: 'Greeting', action: () => console.log('Hello World') },
  ]
});

// The "enter + g" shortcut will remain available after binding
server.bindCLIShortcuts({
  customShortcuts: [
    // This overrides the previous "enter + s" shortcut
    { key: 's', description: 'my updated shortcut', action: () => console.log('foobar') },
  ]
});
```

This works for both dev and preview server.
>>>

Diff:
<<<
diff --git a/packages/vite/src/node/__tests__/shortcuts.spec.ts b/packages/vite/src/node/__tests__/shortcuts.spec.ts
new file mode 100644
index 0000000..c216901
--- /dev/null
+++ b/packages/vite/src/node/__tests__/shortcuts.spec.ts
@@ -0,0 +1,70 @@
+import { describe, expect, test, vi } from 'vitest'
+import { createServer } from '../server'
+import { preview } from '../preview'
+import { bindCLIShortcuts } from '../shortcuts'
+
+describe('bindCLIShortcuts', () => {
+  test.each([
+    ['dev server', () => createServer()],
+    ['preview server', () => preview()],
+  ])('binding custom shortcuts with the %s', async (_, startServer) => {
+    const server = await startServer()
+
+    try {
+      const xAction = vi.fn()
+      const yAction = vi.fn()
+
+      bindCLIShortcuts(
+        server,
+        {
+          customShortcuts: [
+            { key: 'x', description: 'test x', action: xAction },
+            { key: 'y', description: 'test y', action: yAction },
+          ],
+        },
+        true,
+      )
+
+      expect.assert(
+        server._rl,
+        'The readline interface should be defined after binding shortcuts.',
+      )
+      expect(xAction).not.toHaveBeenCalled()
+
+      server._rl.emit('line', 'x')
+      await vi.waitFor(() => expect(xAction).toHaveBeenCalledOnce())
+
+      const xUpdatedAction = vi.fn()
+      const zAction = vi.fn()
+
+      xAction.mockClear()
+      bindCLIShortcuts(
+        server,
+        {
+          customShortcuts: [
+            { key: 'x', description: 'test x updated', action: xUpdatedAction },
+            { key: 'z', description: 'test z', action: zAction },
+          ],
+        },
+        true,
+      )
+
+      expect(xUpdatedAction).not.toHaveBeenCalled()
+      server._rl.emit('line', 'x')
+      await vi.waitFor(() => expect(xUpdatedAction).toHaveBeenCalledOnce())
+
+      // Ensure original xAction is not called again
+      expect(xAction).not.toBeCalled()
+
+      expect(yAction).not.toHaveBeenCalled()
+      server._rl.emit('line', 'y')
+      await vi.waitFor(() => expect(yAction).toHaveBeenCalledOnce())
+
+      expect(zAction).not.toHaveBeenCalled()
+      server._rl.emit('line', 'z')
+      await vi.waitFor(() => expect(zAction).toHaveBeenCalledOnce())
+    } finally {
+      await server.close()
+    }
+  })
+})
diff --git a/packages/vite/src/node/preview.ts b/packages/vite/src/node/preview.ts
index b424de3..6e45f0b 100644
--- a/packages/vite/src/node/preview.ts
+++ b/packages/vite/src/node/preview.ts
@@ -1,5 +1,6 @@
 import fs from 'node:fs'
 import path from 'node:path'
+import type readline from 'node:readline'
 import sirv from 'sirv'
 import compression from '@polka/compression'
 import connect from 'connect'
@@ -107,6 +108,14 @@ export interface PreviewServer {
    * Bind CLI shortcuts
    */
   bindCLIShortcuts(options?: BindCLIShortcutsOptions<PreviewServer>): void
+  /**
+   * @internal
+   */
+  _shortcutsOptions?: BindCLIShortcutsOptions<PreviewServer>
+  /**
+   * @internal
+   */
+  _rl?: readline.Interface | undefined
 }
 
 export type PreviewServerHook = (
diff --git a/packages/vite/src/node/server/index.ts b/packages/vite/src/node/server/index.ts
index 27d694d..5396aab 100644
--- a/packages/vite/src/node/server/index.ts
+++ b/packages/vite/src/node/server/index.ts
@@ -6,6 +6,7 @@ import { get as httpsGet } from 'node:https'
 import type * as http from 'node:http'
 import { performance } from 'node:perf_hooks'
 import type { Http2SecureServer } from 'node:http2'
+import type readline from 'node:readline'
 import connect from 'connect'
 import corsMiddleware from 'cors'
 import colors from 'picocolors'
@@ -408,6 +409,10 @@ export interface ViteDevServer {
    * @internal
    */
   _shortcutsOptions?: BindCLIShortcutsOptions<ViteDevServer>
+  /**
+   * @internal
+   */
+  _rl?: readline.Interface | undefined
   /**
    * @internal
    */
diff --git a/packages/vite/src/node/shortcuts.ts b/packages/vite/src/node/shortcuts.ts
index 1bac571..bbca13d 100644
--- a/packages/vite/src/node/shortcuts.ts
+++ b/packages/vite/src/node/shortcuts.ts
@@ -28,15 +28,28 @@ export type CLIShortcut<Server = ViteDevServer | PreviewServer> = {
 export function bindCLIShortcuts<Server extends ViteDevServer | PreviewServer>(
   server: Server,
   opts?: BindCLIShortcutsOptions<Server>,
+  enabled: boolean = process.stdin.isTTY && !process.env.CI,
 ): void {
-  if (!server.httpServer || !process.stdin.isTTY || process.env.CI) {
+  if (!server.httpServer || !enabled) {
     return
   }
 
   const isDev = isDevServer(server)
 
-  if (isDev) {
-    server._shortcutsOptions = opts as BindCLIShortcutsOptions<ViteDevServer>
+  const customShortcuts: CLIShortcut<ViteDevServer | PreviewServer>[] =
+    opts?.customShortcuts ?? []
+
+  // Merge custom shortcuts from existing options
+  // with new shortcuts taking priority
+  for (const shortcut of server._shortcutsOptions?.customShortcuts ?? []) {
+    if (!customShortcuts.some((s) => s.key === shortcut.key)) {
+      customShortcuts.push(shortcut)
+    }
+  }
+
+  server._shortcutsOptions = {
+    ...opts,
+    customShortcuts,
   }
 
   if (opts?.print) {
@@ -48,7 +61,7 @@ export function bindCLIShortcuts<Server extends ViteDevServer | PreviewServer>(
     )
   }
 
-  const shortcuts = (opts?.customShortcuts ?? []).concat(
+  const shortcuts = customShortcuts.concat(
     (isDev
       ? BASE_DEV_SHORTCUTS
       : BASE_PREVIEW_SHORTCUTS) as CLIShortcut<Server>[],
@@ -87,9 +100,15 @@ export function bindCLIShortcuts<Server extends ViteDevServer | PreviewServer>(
     actionRunning = false
   }
 
-  const rl = readline.createInterface({ input: process.stdin })
-  rl.on('line', onInput)
-  server.httpServer.on('close', () => rl.close())
+  if (!server._rl) {
+    const rl = readline.createInterface({ input: process.stdin })
+    server._rl = rl
+    server.httpServer.on('close', () => rl.close())
+  } else {
+    server._rl.removeAllListeners('line')
+  }
+
+  server._rl.on('line', onInput)
 }
 
 const BASE_DEV_SHORTCUTS: CLIShortcut<ViteDevServer>[] = [
>>>

Rules:
- Work read-only. Do not edit files, install, build or run tests.
- You have no network. Do not try to reach the internet or GitHub.
- Do not ask questions. Work alone and finish in one go.
- Final answer: a numbered list, one problem per item ("1. ...", "2. ..."), with file and line where you can. If you find no problems, write exactly: No problems found.

Task:
Review this pull request. Report only real bugs that break behaviour, each with how to reproduce it. Drop style, naming, polish and hypotheticals.
