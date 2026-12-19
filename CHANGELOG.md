# Changelog

Every change to a rule, a setting or the data goes here, newest first.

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
