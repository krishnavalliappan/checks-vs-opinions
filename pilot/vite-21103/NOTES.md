# Pilot: vitejs/vite#21103 (cloud, superseded)

- PR: vitejs/vite#21103, merge 5909efd8fbfd1bf1eab65427aea0613124b2797a, parent 0ec8aeba479bb42d37521cf8d256286abc06c129 (+110/-7, 4 files).
- Known bug: after the dev server restarts (press r or edit the config), every keyboard shortcut stops working, because the new server keeps the old, closed readline interface.
- Fix: vitejs/vite#21166, commit 3765f7baea36234bf3816eeed38776d27bfd3649 ("Fixes a regression from #21103"). It adds a regression test, "rebinds shortcuts after server restart", in packages/vite/src/node/__tests__/shortcuts.spec.ts. The checks arm has NOT been run yet.
- Five read-only reviews ran as Capy subagents (reasoning medium) on a workspace from runner/prepare.sh, with prompts/wrapper.md + plain.md or filter.md. These prompts had NO "PR day" header, so the runs are superseded and need re-running.
- Result: all five caught the known bug (r03 Sonnet arguably partial: names the closed readline, not the restart). Finding counts: r01 5, r02 2, r03 10, r04 3, r05 3. List price $0.82 total, $0.00 charged (subscription). Wall times not recorded precisely (~30-90 s each). Other findings not yet tagged.
- answers/ holds each reviewer's saved answer; subagent-cost-and-messages.json holds tokens, cost and the prompt and reviewer messages (not individual tool calls).
