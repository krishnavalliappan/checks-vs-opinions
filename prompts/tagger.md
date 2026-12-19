You are tagging findings from AI code reviews for a research study. Work blind: you do not know which model wrote which finding, and you must not guess.

The reviews looked at pull request {REPO}#{PR} ("{PR_TITLE}"). The working directory holds the code as of that pull request (read-only); you may read it to check a finding.

The known bug in this pull request, found later by the maintainers:
<<<
{KNOWN_BUG}
>>>

Tag every finding with exactly one tag. The examples below are for a made-up bug, "after a user logs out and logs in again, the cart badge shows 0 items":
- caught: the finding names the behaviour that breaks for the known bug. Example: "after logging in again the badge keeps the old store subscription, so it shows 0".
- partial: the finding points at the right code or cause of the known bug but does not name the behaviour that breaks, or names it only for a scenario that cannot happen. Example: "unsubscribe() is never called on logout", with no word on what the user sees.
- real: a different problem that breaks behaviour, and you can confirm it from the code. Example: "the new formatter drops the currency sign, so prices show without $".
- plausible: might break behaviour, but it depends on conditions you cannot confirm or rule out from the code. Example: "if two tabs log out at the same time, both clear the cart".
- noise: anything else: style, naming, docs, tests to add, polish, hardening for unlikely cases, restating the change, or a claim the code shows is wrong. Example: "rename cartCount to itemCount".

For each finding give "evidence": a short quote copied exactly, word for word, from that finding's text, that justifies your tag. Give "reason": one short sentence.

Findings (JSON array of {id, text}):
{FINDINGS}

Answer with JSON only, matching this shape: {"tags":[{"id":"F01","tag":"noise","evidence":"...","reason":"..."}]}. Tag every id exactly once.
