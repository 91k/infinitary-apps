# Work an automation leads to is the crew's own

INF-7731, part 1 of the plan INF-7712, which the captain approved with "Approve and build".
The plan's words for it: "A task an automation leads to raises no outcome card and never waits for your Done."
On one day an outside intake automation put 23 cards in front of the captain, 10 of them notes that asked nothing: send and thank-you tasks filed in later turns, from a round's report, that the first mate had not marked `internal_step`.

The host now marks such work itself, from a typed fact it holds: the automation origin.
Work filed or started while answering an automation run, or a crewmate's report or a notice about a task that automation leads to, with none of the captain's words on the way, is stored with `shape.internal_step`, unless the first mate passed `internal_step: false`.
A follow-up a crewmate of such a task files carries the automation as its own saved origin and the same mark.
This reverses the recorded choice that the host infers nothing about who started a task (`docs/task-graph.md`); the origin is a fact, not a reading of words.

What the first mate is now told, in its one home, `INTERNAL_STEP_DESCRIPTION` on `spawn_crewmate` (pointed to from `create_task` and `update_task`): a schedule no longer makes work the captain's; work it files answering an automation, a report or a notice of work one led to, with no words of the captain's, is marked for it, and `false` is only for a run's one answer to the captain, such as a briefing.
`spawn_crewmate` and `create_task` now read `internal_step` by presence, so `false` reaches the host.
Each automation origin now keeps the run it answered, and work filed from such a task's report keeps that run beside its report origin, which rule notes and the run's history read.
A notice about a task an automation leads to now offers that run as the turn's origin, unless it tells of the captain's own Start, and several reads that all name one run count as one.
A task the host marked is the captain's answer again once the captain's start of it hands its brief to the crewmate's inbox, in the one write that words who its answer is for, by message through `update_task` `start_now` or `start_again`, or by its Start or Start again; a start that has not reached the inbox keeps the crew's answer, and a mark the first mate declared, or marked again with `update_task`, stays.
Start again saves the dropped task's run and the host's mark on the fresh row it files; a `replaced-by` link to an existing task carries neither.
An automation run can now be named by its id and number (`r-intake#41`) as well as by its id, and when one turn read two runs of one automation, the refusal names each that way, or a run saved before runs had numbers, or a word-less report's, by the key of the task its notice or report is about, and the bare id names neither.
A run read beside another source no one origin answers, such as a second word-less report of that run or an unrelated report or card choice, is refused unless the filing names one of them.
A word-less report now counts as its task's run when one turn read several, and work from a word-less report, notice or follow-up of a task that only keeps a run, such as a Build row the captain chose, is the crew's.
The new words cost the fixed part about 30 tokens by the app's count (characters / 4).

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool spawn_crewmate · shape
   - Before: Omit it when the captain asked for this result - by message, card choice or schedule: that stays theirs to close.
   - After: Omit it when the captain asked for this result - by message or card choice: that stays theirs to close.
   - Mark: dropped ("or schedule": the host now marks work an automation leads to, said in the sentence added after it)
