# Changelog

Every change to a rule, a setting or the data goes here, newest first.

## 2026-12-19 (S2.5, full logging)
- Every agent run is now logged in full, scrubbed before it is written: the CLI's whole JSON stream (gzipped), every tool call with its arguments and result, stderr, and when each stream line arrived. runs.csv gains CLI and harness versions, the model reported, the prompt hash, start and end times, tool time, turns, tool calls (failed, denied, network-blocked), files read, exit code, canary status, machine, OS, Node and pnpm. Every file and column is described in [DATA.md](DATA.md).
- New results/<set>/<bug>/findings.csv: one row per part of every review answer, with severity, file and line, numbered or not, and whether it sits in the PR's changed lines.
- Failed or aborted runs are kept under raw/failed/ and in results/failed-runs.csv, and never scored.
- Privacy scrub (src/scrub.ts) for e-mail addresses, home folders and token-like strings, applied before anything is written. A test fails if any results file still holds one. The pilot's run-1 Claude transcripts were re-scrubbed: the session file carried the account e-mail.
- Claude Code now runs with `--output-format stream-json --verbose` (it was `json`), so tool calls and their results are logged.
- Codex now runs with `--no-subagents`, skills turned off (`[skills] enabled=false`), and the memories, chronicle and goals features off, on top of the earlier list.
- The canary run is saved in full under results/doctor/canary-<cli>/.
- Tagging moved to tagging/r<n>/ per run. tags.csv gains each tagger's reason and the confirmation time; confirmations go to confirmations.jsonl. Neon's whole T3 thread is saved.
- The check saves the full stdout and stderr of every install, build and test step under check/raw/.
- Pilot run 2: the 6 reviews re-run with full logging, then tagged by Fable, Astra and Neon. Run 2's 25 tags wait for the owner. Run 1 (confirmed) is unchanged.
- Fixes from the S2.5 review: every results file is scrubbed on write (prompts, tagging files and the tie-break answer were not); the scrub also catches secrets inside escaped JSON; CLI output is decoded as a UTF-8 stream; Ctrl-C keeps the partial run in raw/failed/; an invalid tagger answer is a failed run, not saved; a review with no numbered findings is scored `missed` instead of dropped; `confirm` refuses disputed tags; findings keep every cited line range; Claude Grep results in content mode count as files read; cache-write tokens get their own column. Run 2's Claude file lists and every fully logged run's cache-write tokens were re-derived from the saved raw logs.

## 2026-12-19
- The owner confirmed all 21 pilot tags (20:28Z). tags.csv and scores.csv now say `owner_confirmed=yes`, and C1 is no longer a draft. Re-running `tag` keeps a confirmation only while the final tag stays the same.
- The owner accepted the rule that only numbered items count as findings.
- S2 example added: e3-one-bug-two-runs/ and `pnpm cvo one-bug` (figure C4).
- First version of the rules in METHODOLOGY.md (selection, PR-day rule, harness, prompts, rubric, scoring, tagging, reporting).
- Settings in experiment.config.json: cutoff 2026-07-01; reviewers Astra 6.3 medium and high, Opus 5.5 medium; plain and filter prompts; 1 run per bug and 3 runs on a 12-bug subset; taggers Fable 5.2 high and Astra 6.3 high; tie-break Gemini 4 Neon medium.
- Harness moved from the agents VPS to the owner's Mac (macOS) on the owner's call (2026-12-19). There is no `heavy` queue on the Mac, so the unused `harness.useHeavy` setting was removed; runs still go one at a time and tests use at most 2 workers.
- Findings are the numbered items of a review's answer (the wrapper asks for a numbered list). Unnumbered text, such as a closing "test gaps" note, is not scored. Written down in METHODOLOGY.md §6 after the pilot showed one such note (Opus plain).
- Pilot bug vite-21103 added to prs.csv (pre-cutoff, reported separately).
- Tagger rubric examples now use a made-up bug, so the pilot's own bug is not shown to taggers as an example.
- Review and tagger records now include the Node version. The 6 pilot reviews and 2 pilot tag runs were backfilled with v22.22.3, the Node that ran them (same Mac, same session; `doctor` and `check` logged it).
- Check for vitejs/vite builds the vite bundle (`build-bundle`) before the test, as vite's own CI does; the project's pinned pnpm (10.23.0) runs, not ours.
