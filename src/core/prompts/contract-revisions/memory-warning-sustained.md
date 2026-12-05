# A memory warning waits for sustained pressure

INF-8213's approved plan, with the captain's answers "2 minutes" and "After 1 minute of critical": a computer's memory warning opens only after warning or critical readings hold for 2 minutes with no normal reading between, or critical readings for 1 minute, so a short burst no longer reaches the first mate.
The warning's `since` is now the first high reading of that stretch, not the reading that opened it.
The resource-pressure wake, its one home, now says the computer has read warning or critical since `since` without a normal reading, in place of "begun", so the first mate can say how long the computer has been short.
The first mate's served prompt and tools are unchanged, so the fixed context does not grow.

Served sentences this change alters, from `node scripts/served-sentences.ts`: none; the altered sentence rides the resource-pressure wake, which the prompt budget does not count.
The altered wake sentence, marked:

- Before: "This is memory warning <id>, begun <since>, and it is told once: while it lasts, only a first turn to critical is told again, and its end is told when the computer reads normal after a quiet stretch."
- After: "This is memory warning <id>: the computer has read warning or critical since <since> without a normal reading. It is told once: while it lasts, only a first turn to critical is told again, and its end is told when the computer reads normal after a quiet stretch."
- Mark: kept, with "begun" made exact; the told-once rule is unchanged.
