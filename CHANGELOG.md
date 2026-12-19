# Changelog

Every change to a rule, a setting or the data goes here, newest first.

## 2026-12-19
- First version of the rules in METHODOLOGY.md (selection, PR-day rule, harness, prompts, rubric, scoring, tagging, reporting).
- Settings in experiment.config.json: cutoff 2026-07-01; reviewers Astra 6.3 medium and high, Opus 5.5 medium; plain and filter prompts; 1 run per bug and 3 runs on a 12-bug subset; taggers Fable 5.2 high and Astra 6.3 high; tie-break Gemini 4 Neon medium.
- Harness moved to the owner's Mac (macOS). `harness.useHeavy` is off there; runs still go one at a time.
- Pilot bug vite-21103 added to prs.csv (pre-cutoff, reported separately).
