# A committed revision names its files' tree id

The answer to `inf:working-copy:revision` adds the optional `filesTree`: the git tree id at the commit that was read.
The home stores it with the version a review read, so a later version with the same files keeps that review and the proof it accepted, even where the home's own folder lacks the reviewed commit.
A computer from before sends no `filesTree`, and the home carries nothing to a later version by its files unless its own folder holds both commits.
A home from before ignores the field.
A task's delivery, as the `inf:tasks` push and a task's record carry it, adds the optional `reviewSameFiles`: a passed review covers the version on offer because it read another version with the same files.
An older home omits it, and the Review fact then shows no reason.
