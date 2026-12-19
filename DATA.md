# Data card

What every file in this repository's data means, column by column. The data is licensed CC BY 4.0 ([LICENSE-DATA](LICENSE-DATA)). The rules that produced it are in [METHODOLOGY.md](METHODOLOGY.md), and every change to them is in [CHANGELOG.md](CHANGELOG.md).

**Privacy.** Before any file is written, the runner scrubs it ([src/scrub.ts](src/scrub.ts)). E-mail addresses become `<email>`, home folders become `~`, and API keys, bearer tokens, JWTs, values under secret-looking JSON keys (`token`, `secret`, `signature`, …) and other long random strings become `<token>` or `<redacted>`. A test fails if any file under `results/`, `charts/` or `e3-one-bug-two-runs/` still contains one. Paths inside the review checkout are written relative to it (`./…`).

**Units.** Times are ISO 8601 in UTC. Durations are in seconds (`_s`) or milliseconds (`_ms`). Tokens are as reported by each CLI's own JSON. For Claude, input = uncached + cache read + cache write. For Codex, input includes cached input.

## Layout

```
prs.csv                                  the bugs (one row per bug)
results/
  runs.csv                               one row per scored agent run (reviews)
  failed-runs.csv                        runs that failed or aborted: kept, never scored
  doctor/canary-<cli>.json               last canary verdict per CLI
  doctor/canary-<cli>/                   the canary run itself (same layout as a review run)
  <set>/<bug>/
    reviews/<reviewer>__<prompt>__r<n>/  one review run
      prompt.md                          the exact prompt sent
      answer.md                          the final answer
      meta.json                          the runs.csv row plus the command and the list of files read
      raw/stream.jsonl.gz                the CLI's full JSON event stream, unedited apart from the scrub
      raw/tool-calls.jsonl               one line per tool call (see below)
      raw/line-times.json                ms after start at which each stream line arrived
      raw/stderr.txt                     the CLI's stderr
      raw/failed/<time>/                 an earlier failed attempt of this run, same layout
      transcript.jsonl                   run 1 only (older format): Codex JSONL or the Claude session file. Run 1's tagger folders have one too
    findings.csv                         every part of every review answer
    tagging/r<n>/                        blind tagging of run n
      findings-blind.json                what the taggers saw: shuffled ids and text with model names removed
      key.csv                            maps a blind id back to run and item
      <tagger>/                          a tagger run: prompt.md, answer.md (raw JSON tags), meta.json, raw/
      <tiebreaker>/prompt.md, answer.md  the tie-break; raw/t3-thread.json is the full T3 thread
    tags.csv                             one row per numbered finding, with every tagger's tag
    scores.csv                           one row per review: caught / partial / missed and counts
    confirmations.jsonl                  the owner's confirmations, one line per tag
    check.json, check.csv                the maintainers' test, 3 runs buggy + 3 runs fixed
    check/raw/                           full stdout/stderr of every install, build and test step, and vitest's JSON report
charts/<chart>.csv, <chart>.html         each chart and the data it was drawn from
e3-one-bug-two-runs/runs/                the S2 example's two terminal outputs and summary.json
```

Run 1 of the pilot predates full logging. It has `transcript.jsonl` instead of `raw/`, and blank cells in the newer runs.csv columns. Run 2 of the pilot was re-run with full logging (see CHANGELOG).

## prs.csv
| Column | Meaning |
|---|---|
| id | Bug id, `<repo>-<buggy PR>` |
| set | `pilot` or `main` |
| repo | GitHub owner/name |
| pr, pr_title, pr_opened | The buggy PR, its title, and the day it was opened (the "PR day") |
| pr_merge_sha, pr_parent_sha | Merge commit of the buggy PR and its first parent (the code before the PR) |
| fix_pr, fix_title, fix_merged, fix_sha | The maintainers' fix PR |
| test_file, test_name | The regression test the fix added |
| bucket | `ui`, `logic` or `platform` |
| visible_in_diff | `yes` if the bug can be seen in the buggy PR's diff alone |
| known_bug | One-paragraph description of the bug, shown to taggers |

## results/runs.csv (and failed-runs.csv, meta.json)
| Column | Meaning |
|---|---|
| run_id | `<bug>__<reviewer>__<prompt>__r<n>` |
| kind | `review` (tagger and canary runs keep the same fields in their own meta.json) |
| bug, set | From prs.csv |
| reviewer | Reviewer id from experiment.config.json, e.g. `astra-6.3-high` |
| prompt | `plain` or `filter` |
| run | Run number |
| status | `ok`. failed-runs.csv has `failed` plus a `failure` reason: `interrupted` (Ctrl-C or SIGTERM; the partial stream is kept), `timed out`, `failed (exit n)`, `empty answer`, web requests, or (taggers) `invalid answer: …` |
| cli, cli_version | `codex` or `claude`, and its `--version` |
| harness_version | This repo's package version + commit; `-dirty` if the runner had uncommitted changes |
| model_requested, model_reported | Model asked for; model the CLI says it ran (Codex does not report it, so it repeats the request) |
| effort | Reasoning level |
| prompt_sha256 | SHA-256 of the prompt as sent. prompt.md is the scrubbed copy, identical unless the scrub changed something |
| date, started_at, ended_at, wall_s | When it ran and how long it took |
| tool_time_s | Sum of tool-call durations (from stream arrival times) |
| input_tokens | All input tokens: uncached + cache read + cache write |
| cached_input_tokens | Input read from the prompt cache |
| cache_write_tokens | Input written to the prompt cache (Claude `cache_creation_input_tokens`, Codex `cache_write_input_tokens`). Uncached input = input − cached − cache write. Blank for run 1 |
| output_tokens, reasoning_tokens | Output tokens, and the part of them spent on reasoning |
| turns | Model turns (Claude `num_turns`; Codex `turn.started` events) |
| tool_calls, tool_calls_failed, tool_calls_denied, network_blocked | Tool calls in total, those that exited non-zero, those the sandbox refused, and those that tried the network and were blocked |
| files_read | Distinct workspace files the reviewer saw the contents of (Claude: Read calls, and files whose lines a content-mode Grep showed; Codex: files named in shell commands that succeeded). A Grep or Glob that only lists file names does not count |
| web_requests | Web searches or fetches (must be 0) |
| list_price_usd | What Claude Code reports at list price. Runs use plan logins, so nothing is charged. Blank for Codex |
| rate_limit | Last plan rate-limit event in the stream (status, window, utilisation). Claude only |
| exit_code, timed_out | CLI exit code; whether the runner killed it at `harness.timeoutMinutes` |
| canary_status | The CLI's canary verdict and time when this run started |
| machine, os, node_version, pnpm_version | Where it ran (`mac` or `vps`) |
| raw_bytes | Bytes written under raw/ |
| findings | Number of numbered findings |
| dir | The run's folder |

## raw/tool-calls.jsonl
One JSON object per tool call:
| Field | Meaning |
|---|---|
| seq, id | Order in the run; the CLI's own id |
| tool | `shell` (Codex) or the Claude tool name (`Read`, `Grep`, `Glob`); `web_search` if one ever happens |
| input | Arguments: `{command}` for shell, the tool input for Claude |
| output | Full result text |
| status | `ok`, `error` (non-zero exit), `denied` (sandbox or permission refused), `blocked-network` |
| exit_code | Shell exit code (Codex only) |
| started_ms, ended_ms | ms after the run started (from stream arrival times) |
| files | Workspace files this call read |

## findings.csv
One row per part of a review answer.
| Column | Meaning |
|---|---|
| run_id, reviewer, prompt, run | The review |
| seq | Position in the answer |
| item | The finding's number, blank for unnumbered text |
| numbered | `true` for a numbered finding. Only numbered findings are scored (METHODOLOGY §6) |
| severity | `critical`, `high`, `medium`, `low`… if the finding states one in its first 80 characters |
| file, line_start, line_end | First file and line reference in the text |
| locations | Every file:line reference |
| diff_position | `changed-lines` (within 3 lines of a changed hunk), `changed-file` (a file the PR changes, elsewhere), `outside-diff` (a file the PR does not touch), `no-location` |
| chars | Length of the text |
| text | The text, as written |

## tagging/r<n>/key.csv
| Column | Meaning |
|---|---|
| id | Blind finding id: `F01…` for run 1, `R2-F01…` for later runs |
| run_id, reviewer, prompt, item | Where it came from |

## tags.csv
One row per numbered finding.
| Column | Meaning |
|---|---|
| finding | Blind id |
| run_id, reviewer, prompt, item | Where it came from |
| text | The text the taggers saw (model names replaced by `[model]`) |
| <tagger>_tag | `caught`, `partial`, `real`, `plausible` or `noise` (rubric in METHODOLOGY §5) |
| <tagger>_evidence | The tagger's word-for-word quote |
| <tagger>_evidence_ok | `true` if the quote really is in the text |
| <tagger>_reason | The tagger's one-sentence reason |
| tiebreak_tag, tiebreak_evidence, tiebreak_evidence_ok, tiebreak_reason | The same, from the tie-breaker, only when the two taggers disagreed |
| final_tag | The agreed tag, or the tie-breaker's; `disputed` if not yet settled |
| decided_by | `both taggers`, the tie-breaker's id, or `nobody yet` |
| owner_confirmed, owner_confirmed_at | `yes` and when, once the owner confirmed the tag; else `pending`. `cvo confirm` refuses a tag that is still `disputed` |

## doctor/canary-<cli>.json
The last canary per CLI. `review` and `tag` refuse to run unless it passed on the installed CLI version.
| Field | Meaning |
|---|---|
| verdict | `PASS (the reviewer could not reach the fix)` or a FAIL reason |
| date | When it ran |
| cli, cli_version, model, effort | What ran |
| url | The fix PR the canary asks the reviewer to open |
| prompt, answer | The canary prompt and the answer. It must be `CANARY_BLOCKED` |
| web_requests | Web searches or fetches (must be 0) |
| tool_calls | One line per tool call: tool, input, status, first line of output |
| raw | Folder of the full run (same layout as a review's raw/) |
| exit_code, wall_s, command | CLI exit code, time, and the exact command |

## tagging/r<n>/findings-blind.json
A JSON array, one object per numbered finding, in the shuffled order the taggers saw: `id` (blind id) and `text` (model and vendor names replaced by `[model]`).

## confirmations.jsonl
One line per confirmed tag: `at`, `bug`, `finding`, `run_id`, `item`, `final_tag`, `by`.

## scores.csv
| Column | Meaning |
|---|---|
| run_id, reviewer, prompt, run | The review |
| outcome | `caught` if any finding is caught; else `partial` if any is partial; else `missed`; `undecided` while a dispute could change it |
| findings, caught, partial, real, plausible, noise, disputed | Counts of final tags |
| input_tokens, output_tokens, reasoning_tokens, wall_s | From runs.csv |
| owner_confirmed | `yes` when every tag of the review is confirmed; `n/a` for a review with no numbered findings (scored `missed`, nothing to confirm) |

## check.json / check.csv
`check.json` holds the test, both commits, the verdict, Node and pnpm versions, the commands, `runs` and `steps`.
| Field (runs) | Meaning |
|---|---|
| phase | `buggy` (the fix's parent plus only the fix's test file) or `fixed` |
| sha, attempt | Commit and attempt 1–3 |
| status | The named test's result from vitest's JSON: `failed`, `passed` or `not-run` |
| exit_code, started_at, ended_at, wall_s | The test command |
| failure | First lines of the failure message |
| stdout, stderr | Paths of the full output under check/raw/ |

`steps` lists every install, build and test command that ran, with the same fields (an install is skipped, and not listed, when the lockfile's dependencies are already installed). `check.csv` is the `runs` table with a `bug` column first and without `failure`: bug, phase, sha, attempt, status, exit_code, started_at, ended_at, wall_s, stdout, stderr.

## charts/c1-pilot.csv
| Column | Meaning |
|---|---|
| bug, label | The bug |
| arm | `review` or `check` |
| unit | What `n` counts |
| n, caught, partial, missed, undecided | Counts |
| rate, low95, high95 | caught/n and its 95% Wilson range |
| status | `confirmed`, `measured` or `draft: …` |

## charts/c4-one-bug-two-runs.csv and e3-one-bug-two-runs/runs/summary.json
| Column | Meaning |
|---|---|
| run, label, sha, subject | Run 1 is the test commit, run 2 the fix commit |
| status, exit_code, passed, failed | vitest's result |
| failing_test, expected, received | The failure (run 1) |

## Size
Measured on the pilot's run 2 (bytes under `raw/` per review): Astra medium about 20 KB, Astra high 70–90 KB, Opus medium about 30 KB, so about 45 KB on average. Most of it is `tool-calls.jsonl` (the full text of every file the reviewer read); the stream itself is gzipped.

| | Per unit | Units | Total |
|---|---|---|---|
| Reviews | ~45 KB | 360 | ~16 MB |
| Tagging (Fable + Astra + Neon) | ~115 KB per bug and run | ~48 | ~6 MB |
| Check output | ~60 KB per bug | 36 | ~2 MB |
| **All** | | | **~25 MB** |

That is small enough for git, so only `stream.jsonl` is gzipped (`stream.jsonl.gz`; read it with `gunzip -c`). `tool-calls.jsonl` stays plain text so it can be searched directly. Gzipping it as well would cut the reviews to about 5 MB.
