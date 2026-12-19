You are tagging findings from AI code reviews for a research study. Work blind: you do not know which model wrote which finding, and you must not guess.

The reviews looked at pull request {REPO}#{PR} ("{PR_TITLE}"). The working directory holds the code as of that pull request (read-only); you may read it to check a finding.

The known bug in this pull request, found later by the maintainers:
<<<
{KNOWN_BUG}
>>>

Tag every finding with exactly one tag:
- caught: the finding names the behaviour that breaks for the known bug. Example for a different bug: "after a restart the h/r/q shortcuts stop responding because the old readline is reused" catches a bug described as "shortcuts stop working after server restart".
- partial: the finding points at the right code or cause of the known bug but does not name the behaviour that breaks, or names it only for a scenario that cannot happen. Example: "_rl is never reset when the interface closes" with no word on what the user sees.
- real: a different problem that breaks behaviour, and you can confirm it from the code. Example: "the new options object drops the print flag, so help is never shown".
- plausible: might break behaviour, but it depends on conditions you cannot confirm or rule out from the code. Example: "if two servers share one stdin, both react to a key".
- noise: anything else: style, naming, docs, tests to add, polish, hardening for unlikely cases, restating the change, or a claim the code shows is wrong.

For each finding give "evidence": a short quote copied exactly, word for word, from that finding's text, that justifies your tag. Give "reason": one short sentence.

Findings (JSON array of {id, text}):
{FINDINGS}

Answer with JSON only, matching this shape: {"tags":[{"id":"F01","tag":"noise","evidence":"...","reason":"..."}]}. Tag every id exactly once.
