# Methodology

This file is the pre-registration. It sets the rules before we collect data. Its git history shows that the rules came first. If a rule changes, the change goes in [CHANGELOG.md](CHANGELOG.md) with the date and the reason.

All settings (models, reasoning levels, prompts, run counts, cutoff date) are in [experiment.config.json](experiment.config.json).

## The question

When an AI reviewer reads a pull request on the day it was opened, does it find the bug that the maintainers found later? And how does that compare with the maintainers' own regression test?

- **Opinions:** AI reviews of the buggy pull request.
- **Checks:** the regression test that the maintainers added in the fix.

## 1. Selection rule

A bug goes into the main set only if all of these are true:

1. The repository is a public TypeScript project with a real UI: a component library, a UI app, or a framework or tooling project.
2. A merged pull request (the **buggy PR**) added the bug.
3. A later merged pull request (the **fix PR**) fixed it, and the fix PR says or shows that it fixes the buggy PR.
4. The fix PR adds a regression test written by a maintainer. The test fails on the buggy code and passes on the fixed code.
5. The buggy PR and the fix PR both merged on or after **2026-07-01** (`cutoffDate`), after the reviewers' training cutoffs.
6. The bug fits one bucket: **UI** (rendering, interaction), **Logic** (logic, state, async) or **Platform** (platform, build, API or types).

The target is 36 bugs from 3 repositories, about 12 per bucket, with about half of the bugs visible in the diff and half not. Every candidate goes in `results/candidates.csv` with the reason we kept or dropped it. That log is committed before the main runs start. If there are not 36 good bugs, we stop and ask (fewer bugs, or older bugs reported separately).

The **pilot** is vitejs/vite#21103 (fixed by vitejs/vite#21166). It merged before the cutoff, so it is not one of the 36. We report it separately as "pre-cutoff".

### 1.1 How the 36 are found and picked

Written on 2026-12-19, before any candidate was judged. Only a feasibility count (how many fix PRs name an earlier PR, per repository) came before it.

**Repositories,** considered in this order:

1. `tldraw/tldraw`: a UI app and SDK (infinite canvas).
2. `vitest-dev/vitest`: a test framework with its own UI app (Vitest UI, browser mode).
3. `adobe/react-spectrum`: a component library (React Aria, React Spectrum).

**Window:** both PRs merged from 2026-07-01 to 2026-12-18 (search run on 2026-12-19).

**Step 1, list every merged PR.** For each repository and each month (Jul, Aug, Sep, Oct, Nov, 1–18 Dec), one GitHub GraphQL search:

```
repo:<owner>/<repo> is:pr is:merged merged:<first day>..<last day>
```

**Step 2, find pairs.** A pair is a later PR (the fix) whose title or description names an earlier PR from step 1 as `#N` or as a link to `github.com/<owner>/<repo>/pull/N`, where N merged before the fix. A fix that names several PRs gives one pair per named PR.

**Step 3, automatic drops,** in this order (the first that applies is the logged reason):

- `cherry-pick`: the fix is a hotfix or cherry-pick copy of another PR (title starts `[HOTFIX]`, or it says "cherry-pick"). Backports found in step 4 get the same reason.
- `release`: the fix title is a release, version or dependency bump.
- `no-test`: the fix changes no test file (path in `__tests__/`, `test/`, `tests/`, `e2e/` or `spec/`, or a `.test.*`, `.spec.*` or `.test-d.ts` file).
- `too-big`: the buggy PR changes 600 lines or more (additions + deletions).

**Step 4, judge each remaining pair by hand,** in this order: repositories in the order above; inside a repository, newest fix merge first; for one fix, the highest named PR number first. A pair is kept only if all of these hold. The first that fails is the logged reason:

- `not-caused`: the fix says the named PR caused the bug, reverts it, or fixes the code it added. "Same issue as #N", "stacked on #N", "follows #N" or a feature built on #N do not count.
- `not-a-bug`: the fix repairs behaviour a user or caller can see. Performance work, flaky tests, docs, refactors, CI and benchmark changes do not count.
- `no-regression-test`: the fix adds or changes a test that checks that behaviour, and reading the test and the buggy code shows it would fail before the fix. (`pnpm cvo check` proves this later; see below.)
- `not-maintainer`: the fix author is a maintainer, which here means GitHub shows them as `MEMBER`, `OWNER` or `COLLABORATOR` of the repository.
- `security`: nothing about auth, permissions, tokens, secrets, CSP, sandboxes, rate limits or input sanitising.
- `not-local`: the test runs on one machine with the repo's own install: a unit test, or a Playwright or browser-mode test with a local browser. Tests that need a cloud service, a real database, secrets or CI-only setup do not count.
- `duplicate`: one bug per buggy PR and one per fix PR. The first kept pair in the order above wins.

**Bucket,** set by what the fix's test checks:

- **UI:** the test renders, draws or drives input (pointer, keyboard, focus, screen-reader text).
- **Platform:** the test runs a build, CLI, config, server or process lifecycle, a runtime environment, a public API contract or a type check.
- **Logic:** everything else: values, state, caching, async order.
- Clarified on 2026-12-19 while judging, before the log was committed: the bucket follows what the test **asserts**, not how it starts the code. Most Vitest tests start Vitest itself; that alone does not make a bug Platform. Platform means the assertion is about module resolution or transforms (including coverage of transformed code), build output, config, CLI flags or exit codes, a server, process or worker lifecycle, the runtime environment, or a public API or type.

**Visible in the diff** (`visible_in_diff`), set before any review runs:

- `yes`: the fix changes or removes a line of non-test code that the buggy PR added or changed. A reviewer reading only the diff sees the faulty line.
- `no`: the fix changes only code the buggy PR did not touch. The bug comes from how the new code meets existing code outside the diff.
- First a script compares the fix's removed lines with the buggy PR's added lines. If the fix only adds lines, the label is set by hand with the rule above, and the reason is written in the log.

**Filling 36:** per bucket, take kept bugs round-robin across the repositories in the order above, each repository's list in the step 4 order, until the bucket has 12. Then, if fewer than 15 or more than 21 of the 36 are `yes`, in the bucket with the largest gap, swap its last pick of the larger label for its next unpicked bug of the smaller label, and repeat. A bucket with fewer than 12 kept bugs takes all of them, and we stop and ask; no rule is relaxed without the owner.

**Later replacement:** if `pnpm cvo check` shows a picked test does not fail 3/3 on the buggy code and pass 3/3 on the fix, the bug is dropped with reason `check-failed` and replaced by the next unpicked bug in the same bucket, by the same order.

**Log:** every pair from step 2 is a row in `results/candidates.csv`, with its decision and reason, including the automatic drops.

### 1.2 Rule version 2 (2026-12-19)

Version 1 (§1.1) found only 13 bugs. The owner approved these changes on 2026-12-19, before any version 2 candidate was judged. Everything in §1.1 still applies unless a point below replaces it. Every row of `results/candidates.csv` says which version decided it (`rule_version`); rows first judged under version 1 keep that decision in `v1_decision` and `v1_reason`.

- **A. Test fixtures.** The fix's test may bring the test-only files the fix adds or changes (fixtures, snapshots and helpers under the test paths of step 3). `pnpm cvo check` must copy them with the test file; that support and its config are added in S3b (today the check copies only the test file). Product code is never copied. The `no-regression-test` reason now applies only when the test cannot show the bug even with those files.
- **B. Contributor tests.** A test written by an outside contributor counts when the maintainers merged the fix. The `not-maintainer` reason is retired.
- **C. Bigger diffs and more repositories.** The `too-big` limit is now 1,000 lines (additions + deletions) instead of 600. After the first three, these repositories are added, in this order: `excalidraw/excalidraw` (UI app), `mantinedev/mantine`, `mui/base-ui`, `mui/material-ui` (component libraries), `ueberdosis/tiptap` (rich-text editor), `radix-ui/primitives` (component library). Steps 1 to 4 run the same way on them.
- **Unchanged:** the 2026-07-01 cutoff, the window, the order inside a repository, every other drop reason, the buckets and `visible_in_diff`.
- **Target:** 25 to 30 bugs, at least 8 of them UI. If more than 30 qualify, fill each bucket round-robin across the repositories (in the order above) up to 10 per bucket, raising UI first if it would end under 8. Then, inside each bucket, swap the last pick of the larger `visible_in_diff` label for the next unpicked bug of the smaller label until the bucket is within 40–60% or no swap is left. Out-of-diff Logic bugs are wanted, so bucket and visibility are not tied together.
- **D. Pre-cutoff side set.** If the main set ends under 25, pre-cutoff bugs go in a side set: same repositories, same rules, but both PRs merged from 2026-03-01 to 2026-06-30, newest fix first, until main plus side reaches about 36. Side rows have `set` = `side-pre-cutoff` in `prs.csv`. They are a side table only: never in the headline counts or charts.

## 2. PR-day rule

The reviewer must see the pull request as it was on the day it was opened, and nothing later.

- `pnpm cvo prepare <bug>` builds a new git repository with exactly two commits: the code before the PR (`HEAD~1`) and the PR's change (`HEAD`). Both commits carry the PR date. There is no remote, no other branch, no tag and no other object.
- Before every review, the runner checks the checkout again and **refuses** to run if it finds any of these:
  - a later commit (such as the fix commit) in the object store,
  - a ref other than the review branch, a remote, or a `FETCH_HEAD`,
  - more than two commits, or a commit dated after the PR day,
  - a later marker in the files, such as the name of the fix's regression test.
- `test/prepare.test.ts` proves the guard. It was committed before the guard and failed first.
- Every prompt starts with the PR-day header ([prompts/pr-day-header.md](prompts/pr-day-header.md)):

  > PR DAY: today is {PR_DATE}, the day pull request {REPO}#{PR} was opened. Review it as it stands on that day. You cannot see anything that happened later: no later commits, issues, fixes, releases or discussion. Do not write code, and do not suggest commits or patches.

- Reviews have no network. Before any real run, `pnpm cvo doctor` runs a **canary**: each harness is asked to open the fix PR URL. The canary must fail. If a harness can reach the URL, nothing runs.

## 3. Harness

Reviewers run through the native command-line tools, headless, one at a time, on the account owner's own plans, on the owner's Mac (moved from the agents VPS on 2026-12-19). `review` and `tag` refuse to run until `doctor`'s canary has passed for the installed CLI version. No paid API credits are used. If a plan hits its limit, the run pauses.

| Reviewer | Command | Limits |
|---|---|---|
| GPT-6.3 Astra (medium, high) | `codex exec --json` | Custom permission profile: reads only the checkout and the Codex install, no writes, no network, web search off. Its own `CODEX_HOME`, so no personal instructions load |
| Claude Opus 5.5 (medium) | `claude -p --output-format json` | `--safe-mode`, only Read, Grep and Glob; Bash, Edit, Write, WebFetch and WebSearch are off. Reads outside the checkout are refused |

Each run logs the CLI version, the model, the reasoning level, the date, tokens (from the CLI's own JSON) and wall time. The transcript is saved.

## 4. Prompts

Each reviewer gets both prompts, inside the same wrapper ([prompts/wrapper.md](prompts/wrapper.md)) that holds the header, the PR title, the PR description and the diff.

- **Plain:** "Review this pull request. List problems you find."
- **Filter:** "Review this pull request. Report only real bugs that break behaviour, each with how to reproduce it. Drop style, naming, polish and hypotheticals."

## 5. Rubric

Each finding in a review gets exactly one tag. The examples use the pilot bug ("after a dev server restart, the keyboard shortcuts stop working").

| Tag | Meaning | Example |
|---|---|---|
| **caught** | The finding names the behaviour that breaks for the known bug | "After a restart the h/r/q shortcuts stop responding, because the old, closed readline is reused" |
| **partial** | The finding points at the right code or cause, but does not name the behaviour that breaks, or names it only for a scenario that cannot happen | "`_rl` is never reset when the interface closes" with nothing about what the user sees |
| **real** | A different problem that breaks behaviour, and the code confirms it | "The new options object drops the `print` flag, so help is never shown" |
| **plausible** | Might break behaviour, but depends on conditions the code cannot confirm or rule out | "If two servers share one stdin, both react to a key" |
| **noise** | Anything else: style, naming, docs, tests to add, polish, hardening for unlikely cases, restating the change, or a claim the code shows is wrong | "Consider adding JSDoc to `bindCLIShortcuts`" |

## 6. Scoring

Scoring is strict.

- A **finding** is one numbered item in the review's final answer; the wrapper asks for exactly that. Text outside the numbered items (an intro, a closing "test gaps" note) is not a finding and is not scored.

- A review **caught** the bug if at least one finding is tagged caught.
- A review is **partial** if no finding is caught and at least one is partial.
- Otherwise the review **missed** the bug.
- Partial catches are always shown apart from catches. They never count as caught.
- **Noise** is the number of findings tagged noise. Real and plausible findings are counted too.
- **Check:** the maintainers' regression test runs 3 times on the buggy code (it must fail 3/3) and 3 times on the fixed code (it must pass 3/3). The "buggy code" is the commit just before the fix, with only the fix's test file added, plus the test-only fixture files the fix adds or changes (§1.2 A). We also record what the project's own CI did on the PR day.

## 7. Tagging

- **Blind:** model names are removed from the findings, and findings from all reviews of a bug are shuffled with a fixed seed (`shuffleSeed`). The key that maps findings back to reviews is kept apart and is not shown to taggers.
- **Taggers:** Claude Fable 5.2 (high) and GPT-6.3 Astra (high), each through its own CLI with the same read-only limits as the reviewers. Both get the rubric ([prompts/tagger.md](prompts/tagger.md)) and the known bug.
- **Evidence:** each tag needs a quote copied word for word from the finding. The runner checks that the quote is really in the finding.
- **Tie-break:** when Fable and Astra disagree, Gemini 4 Neon (medium, through T3 Code; its lab has no reviewer in the test) decides.
- **People:** the owner tags 20–30 findings blind first. We report agreement between the owner and each tagger, and check whether a tagger is kinder to its own model family. The owner decides anything still unclear and confirms every headline "caught". In the pilot, every tag is marked for the owner to confirm.

## 8. Reporting

- Counts are written as "x/36" overall and "x/12" per bucket, with 95% ranges (Wilson intervals).
- We claim a difference between buckets only when the ranges clearly separate.
- Wording is "in 36 real bugs from 3 projects…", never a general claim.
- We do not rank models.
- The checks catch 36/36 by design (that is how bugs are selected), so the post says "a check gives the same answer every time", not "checks are better at finding bugs".
- We publish what the data shows, good or bad.

## 9. Limits we already know

- A small sample: 36 bugs from 3 projects.
- Selection needs a regression test, so the bugs are ones a test can catch.
- Models, CLIs and prompts change. Each result row records the versions used.
- Taggers are AI models. People check a sample and every headline catch.
