Each run in a computer's heavy-run line gains the optional `ageMs`: the milliseconds since it joined that line, computed by the computer that owns the line from the join time it saved (docs/heavy-runs.md, "What the task shows").
It rides the `inf:computer:load` answer and the computer resources view's line facts.
A home without this change reads a computer's answer without it, so its Run row says nothing of how long a run has waited.
A computer without this change answers without it, and its home shows that computer's runs as before, with no wait.
