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
| GPT-6.3 Astra (medium, high) | `codex exec --json` | Custom permission profile: reads only the checkout and the Codex install, no writes, no network, web search off. Its own `CODEX_HOME`, so no personal instructions load. Skills, memories and subagents off |
| Claude Opus 5.5 (medium) | `claude -p --output-format stream-json --verbose` | `--safe-mode`, only Read, Grep and Glob; Bash, Edit, Write, WebFetch and WebSearch are off. Reads outside the checkout are refused |

Each run is logged in full: the CLI's whole JSON stream, every tool call with its result, and a metadata row (versions, model, reasoning level, times, tokens from the CLI's own JSON, tool calls, files read, exit code, canary status, machine). E-mail addresses, home folders and token-like strings are scrubbed before anything is written. A failed or aborted run is kept and never scored. [DATA.md](DATA.md) lists every file and column.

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
- **Check:** the maintainers' regression test runs 3 times on the buggy code (it must fail 3/3) and 3 times on the fixed code (it must pass 3/3). The "buggy code" is the commit just before the fix, with only the fix's test file added. We also record what the project's own CI did on the PR day.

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
