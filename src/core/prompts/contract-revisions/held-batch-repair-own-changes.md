# A held batch's repair carries only its own changes

INF-7621's plan, from the captain's pick on INF-7598's card: "Only the held changes and its fix; waiting changes go next".
Every answer to a held batch used to combine the held changes with every change waiting in line, so each repair checked changes no run had seen beside the fix and could hold again on them.
Now a fix joining, the awaited fix after a send-back, checks failing again with a fix, Try again and a send-back each combine only the held changes, less any sent back, and the approved fixes; changes approved meanwhile form the next batch.
An approval at the early run's version and words while that run still runs waits for the run instead of combining again.

What the crew and the first mate are now told:

- `app_change`'s `project-batch-answer` line says Try again takes the batch's approved fix and nothing else from the line.
- `check_change`'s answers to a fix declaration, a fix already approved, a send-back beside a fix and a send-back say the line waits for the next batch, and that a send-back leaving no change ends the batch.
- The `batch-repair` skill says the same where it describes a fix's approval, a send-back and both at once.
- The `batch-rebuild` wake says a rebuilt version joins its batch's next combine only before that batch ever holds.

Homes: the first mate's rule is the action's line; the crewmate's are `check_change`'s answers, the `batch-repair` skill and the `batch-rebuild` wake; none is said twice.
No sentence of the measured prompt or tool surface changed: `node scripts/served-sentences.ts` lists none for either instruction set, so the fixed context costs nothing more.

The altered sentences outside the measured text, marked:

1. `project-batch-answer` line
   - Before: Try a project's held batch of the captain's approved changes again on your own judgment, with every change waiting in line;
   - After: Try a project's held batch of the captain's approved changes again on your own judgment, with its approved fix and nothing else from the line;
   - Mark: kept (says what Try again now carries).
2. `check_change` fix answer
   - Before: Otherwise, once approved, it joins the held batch behind the changes already there, with every change approved meanwhile behind it, the batch is combined again and its checks run again.
   - After: Otherwise, once approved, it joins the held batch behind the changes already there, the batch is combined again with nothing else, and its checks run again; changes approved meanwhile wait for the next batch.
   - Mark: kept (the new rule).
3. `check_change` fix already approved
   - Before: so it joins the held batch now behind the changes already there, with every change approved meanwhile behind it.
   - After: so it joins the held batch now behind the changes already there, and changes approved meanwhile wait for the next batch.
   - Mark: kept (the new rule).
4. `check_change` send-back beside a fix
   - Before: Otherwise the batch is combined again with the fix and every change waiting in line, without the changes sent back, and its checks run again.
   - After: Otherwise the batch is combined again with the fix and the remaining changes alone, and its checks run again; changes waiting in line go up in the next batch.
   - Mark: kept (the new rule).
5. `check_change` send-back
   - Before: The rest of the batch is being combined again with the changes that waited in line, and its checks run again.
   - After: The rest of the batch is being combined again, with nothing from the line, and its checks run again; with no change left, the batch ends and the line forms the next one.
   - Mark: kept (the new rule, and what a send-back of every change does).
6. `batch-repair` skill, a fix's approval
   - Before: approved otherwise, it joins the held batch with every change waiting in line behind it, and ends the hold.
   - After: approved otherwise, it joins the held changes alone and ends the hold; changes waiting in line go up in the next batch.
   - Mark: kept (the new rule).
7. `batch-repair` skill, a send-back
   - Before: The rest combine again with the changes that waited in line, and the checks run again.
   - After: The rest combine again, with nothing from the line, and the checks run again; a send-back that leaves no change ends the batch.
   - Mark: kept (the new rule).
8. `batch-repair` skill, both at once
   - Before: then it is combined once, with the fix and every change waiting in line, without the changes sent back, unless
   - After: then it is combined once, with the fix and the remaining changes alone, unless
   - Mark: kept (the new rule).
9. `batch-rebuild` wake
   - Before: Once its own checks pass, the rebuilt version waits right behind that batch's changes, joins it if the batch is combined again, and goes first in the next batch
   - After: Once its own checks pass, the rebuilt version waits right behind that batch's changes, joins it if the batch is combined again before it ever holds, and goes first in the next batch
   - Mark: kept (a batch that held takes no change from the line, a rebuilt one included).
