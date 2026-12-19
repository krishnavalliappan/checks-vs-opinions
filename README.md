# checks-vs-opinions

Do AI code reviews catch real bugs that the maintainers' own regression tests catch? A small, reproducible experiment.

For each known bug, we take the pull request that added it and ask AI reviewers to review it **as on the day it was opened** (no web, no later history). Then we run the regression test that the maintainers added later: 3 times on the buggy code (it must fail) and 3 times on the fixed code (it must pass).

- **Rules:** [METHODOLOGY.md](METHODOLOGY.md) (written before the data).
- **Settings:** [experiment.config.json](experiment.config.json) (models, reasoning levels, prompts, run counts, cutoff date).
- **Bugs:** [prs.csv](prs.csv).
- **Changes to rules or data:** [CHANGELOG.md](CHANGELOG.md).

## Status

Pilot only (S1): one pre-cutoff bug, vitejs/vite#21103 (fixed by vitejs/vite#21166). The pilot tests the harness and the method. It is not a result. The main set of 36 post-cutoff bugs comes next.

| Arm | Pilot result (vite#21103) |
|---|---|
| AI review | See [results/pilot/vite-21103/scores.csv](results/pilot/vite-21103/scores.csv) (run 1: all 21 tags confirmed by the owner on 2026-12-19; run 2, fully logged: 25 tags pending) |
| Check | See [results/pilot/vite-21103/check.json](results/pilot/vite-21103/check.json) |

Chart C1 (pilot): [charts/c1-pilot.html](charts/c1-pilot.html), data in [charts/c1-pilot.csv](charts/c1-pilot.csv).

**One bug, two runs (S2):** a made-up example where the test fails first, then passes after the fix. Replay it with `pnpm cvo one-bug`. See [e3-one-bug-two-runs/](e3-one-bug-two-runs/) and figure C4 ([charts/c4-one-bug-two-runs.html](charts/c4-one-bug-two-runs.html)).

## Quickstart

You need Node 22.12+, pnpm, git, and the two CLIs signed in to your own plans: [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`) and the [Codex CLI](https://github.com/openai/codex) (`codex`). No API keys: if `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set, `doctor` stops.

```sh
pnpm install
pnpm cvo doctor                 # checks versions and logins, then the network canary must FAIL to reach the fix PR
pnpm cvo review vite-21103 --run 2   # 6 new reviews: 3 reviewer setups x 2 prompts (--dry-run only prints the commands)
pnpm cvo check vite-21103       # the maintainers' test: 3x on buggy code (must fail), 3x on fixed code (must pass)
```

`results/runs.csv` already holds the pilot's run 1, so `review` skips those runs. Use `--run 2` (or `--force`) to make new ones. `review` refuses to start until `doctor`'s canary has passed for your CLI versions.

Other steps:

| Command | What it does |
|---|---|
| `pnpm cvo prepare <bug>` | Builds the PR-day checkout in `~/.cache/cvo/ws/<bug>`: the code before the PR plus the PR's change, two commits, no later history. Refuses if anything later is found |
| `pnpm cvo tag <bug> --run <n>` | Removes model names, shuffles, and runs the two blind AI taggers. Disagreements go to a tie-breaker (`--tiebreak <answer.json> --tiebreak-raw <thread.json>`) |
| `pnpm cvo confirm <bug> --run <n>` | Records the owner's confirmation of a run's tags (`--ids` for some, `--at` for the time) |
| `pnpm cvo findings <bug>` | Rebuilds findings.csv from the review answers |
| `pnpm cvo one-bug` | Replays the S2 example in [e3-one-bug-two-runs/](e3-one-bug-two-runs/): the test fails at the test commit (expected 100, got 50), then passes at the fix commit. Draws figure C4 |
| `pnpm cvo charts` | Draws chart C1 from the data and checks that every bar matches its CSV |
| `--dry-run` | On any step: shows what would run, without calling a model or running tests |

`review` and `check` run one job at a time. `check` keeps vitest at 2 workers. Data (mirrors, checkouts, installs) goes to `~/.cache/cvo` (`CVO_DATA_DIR` to change it).

## How the reviewers are fenced in

- **Codex** (`codex exec --json`): a separate `CODEX_HOME` with only a link to your login (removed after each run) and a permission profile that can read only the checkout and the Codex install. No writes, no network, web search off, no skills, memories or subagents.
- **Claude Code** (`claude -p --output-format stream-json --verbose`): `--safe-mode` (no CLAUDE.md, hooks or plugins), only Read, Grep and Glob. Edit, Write, Bash, WebFetch and WebSearch are off, and reads outside the checkout are refused.
- The canary in `doctor` asks each harness to open the fix PR. Both must answer `CANARY_BLOCKED`. Logs are in [results/doctor/](results/doctor/).

## What is saved per review

`results/<set>/<bug>/reviews/<reviewer>__<prompt>__r<n>/`: the exact prompt, the final answer, `meta.json`, and under `raw/` the CLI's full JSON stream (gzipped), every tool call with its result, and stderr. One row per run goes to [results/runs.csv](results/runs.csv) (versions, model, times, tokens, tool calls, files read, exit code, canary, machine), and one row per finding to `findings.csv`. Failed runs are kept in `raw/failed/` and never scored. E-mail addresses, home folders and token-like strings are scrubbed before anything is written. [DATA.md](DATA.md) describes every file and column.

## Limits

- A pilot of one bug says nothing about how often reviews catch bugs.
- The pilot bug is visible in the diff, so it is an easy case for a review.
- Codex's JSON does not name the model it used; we log the model we asked for.
- `list_price_usd` is what Claude Code reports at list price. Runs use plan logins, so nothing is charged.

## Licence

Code: MIT ([LICENSE](LICENSE)). Data and results: CC BY 4.0 ([LICENSE-DATA](LICENSE-DATA)).
