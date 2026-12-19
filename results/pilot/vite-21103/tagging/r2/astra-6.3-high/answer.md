{
  "tags": [
    {
      "id": "R2-F01",
      "tag": "plausible",
      "evidence": "That can conflict with Vitest's own stdin handling, such as watch-mode keys.",
      "reason": "The test opens real stdin, but interference with Vitest's watch-mode handling is unconfirmed."
    },
    {
      "id": "R2-F02",
      "tag": "caught",
      "evidence": "Dev server shortcuts stop working after restart.",
      "reason": "It identifies the exact failure and explains why the closed readline interface survives restart."
    },
    {
      "id": "R2-F03",
      "tag": "noise",
      "evidence": "It would be safer to keep a reference to the previous `onInput` and remove only that one.",
      "reason": "The internal readline interface has no other registered line listeners in the code."
    },
    {
      "id": "R2-F04",
      "tag": "caught",
      "evidence": "A closed readline interface does not emit `'line'`, so every shortcut stops responding.",
      "reason": "It correctly describes both the restart failure and its underlying cause."
    },
    {
      "id": "R2-F05",
      "tag": "noise",
      "evidence": "Pressing the shortcut still executes the original action.",
      "reason": "The stated reproduction leaves stdin paused, so pressing the shortcut executes neither action."
    },
    {
      "id": "R2-F06",
      "tag": "real",
      "evidence": "Resume stdin after the restart and invoke the shortcut. It prints “old”.",
      "reason": "Once stdin resumes, the saved shortcuts take precedence over newly registered plugin actions."
    },
    {
      "id": "R2-F07",
      "tag": "caught",
      "evidence": "All shortcuts stop working after a normal dev server restart.",
      "reason": "It correctly identifies the unresponsive shortcuts caused by retaining the closed interface."
    },
    {
      "id": "R2-F08",
      "tag": "real",
      "evidence": "the other server gets the first server's shortcuts.",
      "reason": "The merge modifies the supplied array, allowing earlier registrations to transfer between servers."
    },
    {
      "id": "R2-F09",
      "tag": "real",
      "evidence": "the close handler responsible for disposing of readline never runs.",
      "reason": "The unstarted dev server skips HTTP closure, leaving its readline interface undisposed."
    },
    {
      "id": "R2-F10",
      "tag": "real",
      "evidence": "old plugin actions override newly registered actions for the same keys",
      "reason": "The restart merge gives saved registrations priority over replacement plugin registrations."
    },
    {
      "id": "R2-F11",
      "tag": "real",
      "evidence": "Pressing `x` now invokes the original action because the first merge appended it to the caller’s array.",
      "reason": "Reusing the mutated array restores the original action with higher priority."
    },
    {
      "id": "R2-F12",
      "tag": "noise",
      "evidence": "The tests do not verify that duplicate readline interfaces are prevented.",
      "reason": "This identifies a test coverage gap without demonstrating a current behavioral defect."
    },
    {
      "id": "R2-F13",
      "tag": "caught",
      "evidence": "After pressing `r` or triggering a configuration restart, shortcuts stop responding.",
      "reason": "It explicitly identifies the known failure and the retained closed interface."
    },
    {
      "id": "R2-F14",
      "tag": "real",
      "evidence": "The test leaves a listener attached to `process.stdin`",
      "reason": "The dev server never listens, so its shutdown path skips the HTTP close event that releases readline."
    },
    {
      "id": "R2-F15",
      "tag": "real",
      "evidence": "a second action can start while the first is still running.",
      "reason": "A plugin can rebind during an asynchronous action and install a handler with a fresh guard."
    },
    {
      "id": "R2-F16",
      "tag": "real",
      "evidence": "overriding freshly registered actions with old closures and retaining shortcuts from removed plugins.",
      "reason": "The saved shortcut array is reapplied with priority over the replacement server's registrations."
    },
    {
      "id": "R2-F17",
      "tag": "caught",
      "evidence": "after the first `r + enter` or config-file change, every shortcut stops working.",
      "reason": "It correctly traces the known failure to rebinding the closed readline interface."
    },
    {
      "id": "R2-F18",
      "tag": "real",
      "evidence": "a second execution starts while the first is still running.",
      "reason": "Rebinding creates an independent action guard that permits concurrent execution."
    },
    {
      "id": "R2-F19",
      "tag": "real",
      "evidence": "earlier shortcuts are pushed into the caller's own array.",
      "reason": "The merge directly mutates caller-owned data whenever earlier keys are missing."
    },
    {
      "id": "R2-F20",
      "tag": "caught",
      "evidence": "subsequent keyboard shortcuts no longer work.",
      "reason": "It correctly connects the restart failure to reuse of the closed readline interface."
    },
    {
      "id": "R2-F21",
      "tag": "caught",
      "evidence": "Plugin-provided shortcuts also stop working after restart, even when a fresh interface exists.",
      "reason": "It identifies the same observable restart failure through a valid plugin scenario where closing the old interface pauses shared stdin."
    },
    {
      "id": "R2-F22",
      "tag": "real",
      "evidence": "the replacement listener accepts further input immediately, allowing overlapping actions.",
      "reason": "Each binding creates a separate guard that ignores actions still running under the previous listener."
    },
    {
      "id": "R2-F23",
      "tag": "real",
      "evidence": "Server B unexpectedly receives `x` as well",
      "reason": "Reusing the mutated options object transfers server A's shortcut to server B."
    },
    {
      "id": "R2-F24",
      "tag": "real",
      "evidence": "Reusing that array across servers can unintentionally transfer one server’s shortcuts to another.",
      "reason": "The merge pushes existing registrations directly into the supplied array."
    },
    {
      "id": "R2-F25",
      "tag": "real",
      "evidence": "Reusing that array across servers can unintentionally register shortcuts belonging to another server",
      "reason": "The caller's array retains merged registrations that subsequent bindings will reuse."
    }
  ]
}
