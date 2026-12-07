# Credit a declared pass on a held batch's early run

Part 3 of INF-9435's approved plan (absorbs INF-8069; captain approved the plan card):

- `check_change`'s `batch.passed` description (`BATCH_DECLARATION_DESCRIPTION` in `src/core/pi/forgeTools.ts`) now says `passed` names the held version or the early run's version when a rerun passed its failed checks (+5 tokens in the crewmate tool schema; Firstmate fixed context unchanged).
- `check_change`'s `batch.passed` refusal for another version (`BATCH_DECLARATION_WORDS.passedOtherVersion`) now names both accepted versions (the held version and, when present, the early run's version), refuses declaring `passed` when no failed checks are recorded yet (`no-failed-checks`) or beside `batch.fix` `false` for the fix that owns that early run (`passedTrialWithWithdraw`), and `BATCH_DECLARATION_WORDS.passedRecorded` distinguishes a pass recorded at the early run's version from one at the held version.
- `open_change`'s batch-route confirm answer (`BATCH_OPEN_WORDS.replacesPassedTrial`) now names a passed early run that was restarted with the same files and states the cause (reworded title/What changed, or a new commit) and how to keep the earlier run.
- The `batch-repair` skill (`resources/runbooks/batches/skills/batch-repair/SKILL.md`) adds one line under "Fix forward" to keep the fix's title and What changed once the early run passed unless its files change, and updates "Merge the version that passed on a rerun" to cover crediting the early run's version as well as the held version.

Homes: `BATCH_DECLARATION_DESCRIPTION` owns the tool parameter summary, `BATCH_DECLARATION_WORDS` and `BATCH_OPEN_WORDS` own tool answers, and the `batch-repair` skill owns the repair procedure.
