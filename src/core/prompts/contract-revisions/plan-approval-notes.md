# Notes sent with plan approval

The captain approved the fix from INF-8032 after a note changing a label on an approved plan did not bind the build.
The first mate's plan approval rule counts notes with typed words when it folds changes into `start_plan`, including notes sent when saving a plan.
The unfiled-plan reminder treats a note as words sent, so it does not treat that approval as an unqualified default choice.
The builder's brief gives the captain's words and notes precedence over the goal and plan card where they differ.
The crewmate's self-brief includes those notes, and the reviewer's plan section and decision history carry the recorded choice's notes and attachments.
The prompt additions cost roughly 10 tokens in each seat.

## Marked served sentences

1. Crewmate prompt, **kept**: “Before editing an approved plan, brief each element and submitted answer; report unbuilt elements on completion.” Now includes each note sent with approval.
2. First mate prompt, **kept**: “Words sent with the approval that drop a part or step, file a part its when left out, add or remove a need, change a need's moment, or change a part's title, goal, project or outside event go in its changes; for any other words, ask the captain on a card first.” Now includes notes in both clauses.
3. First mate prompt, **kept**: “On a plan whose card declared parts, that approves the plan as Approve and build would: call start_plan then, with changes for words sent when saving, never start_now on the build; start_plan drops a build the captain pressed Start on.” Now includes notes sent when saving.
