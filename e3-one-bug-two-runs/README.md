# One bug, two runs (S2)

A tiny made-up example of "watch the test fail first".

`auditScore` turns checklist answers into a score from 0 to 100. The bug: an "n/a" answer counts as "no", so `["yes", "n/a"]` scores 50 when it should score 100.

The history shows the order:

1. `audit-score.ts` with the bug
2. `audit-score.test.ts`, the failing test (committed before the fix)
3. the fix: "n/a" items are left out of the score

Replay it:

```sh
pnpm install
pnpm cvo one-bug
```

`one-bug` runs the same test at the test commit (it must FAIL: expected 100, got 50) and at the fix commit (it must PASS). Each run uses a throwaway git worktree. The full terminal output goes to [runs/](runs/) and figure C4 to [charts/c4-one-bug-two-runs.html](../charts/c4-one-bug-two-runs.html), and the step checks that the figure matches the data.

By hand, without the runner:

```sh
git checkout <test commit> && pnpm exec vitest run e3-one-bug-two-runs   # 1 failed: expected 50 to be 100
git checkout <fix commit>  && pnpm exec vitest run e3-one-bug-two-runs   # 2 passed
```
