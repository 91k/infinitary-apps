# An approved plan's chain is filed in one call

INF-7341's plan, part 1, which the captain approved with the words "this should be baked into the infinitary app logic, not written as direction".
Before it, the first mate filed an approved plan's pieces one create_task at a time and linked each step by hand, so a missed link or a wait on the wrong moment rested on the model following a sentence.

What the first mate is now told:

- `update_task start_plan` replaces `start_steps`: on an approved plan's key it files every part and step the plan card declared, with each link, in one write, and answers each key and when it starts; a second call files nothing new.
- Its `changes` carry the first mate's reading of words sent with the approval, each a typed edit of a declared part or step; `careful` names part ids only when the captain's words differ from the card's careful answer.
- The core's approval sentence now says to call start_plan, to file and link none of its parts by hand, to put changes in `changes`, and to ask the captain on a card first for any other words.
- A new wake, `plan-unfiled`, tells the first mate once when a default-choice approval with no words beside it filed nothing after its turn on the plan's close ended.
- On a plan whose card declared parts, the captain's Start on its saved build is that plan's approval: its `captain-start` wake names the plan (`savedPlan`) and tells the first mate to call start_plan on it instead of start_now, and start_plan files the parts in that build's place. A Start start_plan never answers starts nothing whole and sends `plan-unfiled` once, naming the build (`savedBuild`).
- A part that needs approved work in another project now waits for that work's merge, as the captain chose; start_plan's answer and the part's constraint say merged.
- A by-key tasks read of a plan whose card declared parts shows them as `plan_parts`, and start_plan's `changes` description says that is where the part ids are; a change naming an id the card did not declare is refused with the declared ids listed. The live evaluation found a first mate that could not see the ids guess one, be refused and file the parts by hand.

What a planner is now told: its plan card declares in `parts` each task the approval files, each title at most 64 characters as a task's is, and what each needs at the earliest moment that suffices, a step's prerequisites may name parts, a part only for some answers carries `when`, and the careful question's values are part ids. The `emit_card parts` description also says that a card with two or more parts asks that careful question, one checkbox per part id. In the live evaluation, planners that read the rule only in the card contract left the question out of two two-part cards.

Homes: the call's behavior and its fields are `update_task start_plan`'s one description, the approval rule is the core's, the planner's rule is the card contract's answer text with the shape on `emit_card parts`, and the reminder is its wake's. Only the careful question is said twice: in the card contract for every plan card, and on `emit_card parts`, where the planner writes the parts.
The core's rewritten approval sentence costs about 10 tokens more than the one it replaces and start_plan's fields about 60 more than start_steps', and the fixed context stays inside its boundary (`tests/firstmate-fixed-context.test.ts`).
The host decides nothing a person meant: it checks references, applies typed changes and files; which words are changes, and whether a choice approved the plan, stay the first mate's reading.

Served sentences removed or altered (`node scripts/served-sentences.ts`, against the plan-steps version this builds on):

1. prompt (first mate)
   - Before: In the approval's turn, before filing its pieces, the first mate calls update_task start_steps on a plan whose card declared steps for the captain, files each piece waiting on a step blocked by that step's key, and links each piece a step needs done first with update_task blocked_by on the step's key, so the step's card waits until that work is done.
   - After: In the approval's turn the first mate calls update_task start_plan on a plan whose card declared parts or steps: it files every part, step and link in one write, each waiting on exactly what it needs, so file and link none of them by hand and put up no card for a step.
   - Mark: moved (the host now files and links what the first mate linked by hand; the call is the new sentence).
2. prompt (first mate)
   - Before: Every piece and step waits on exactly what it needs: it starts as soon as it can be done, never earlier.
   - After: "each waiting on exactly what it needs", in the sentence above; the planner's sentence says each need is "at the earliest moment that suffices".
   - Mark: moved.
3. prompt (first mate)
   - Before: A saved plan starts its steps only when its build starts; Abandon starts none.
   - After: "A saved plan's start_plan waits until the captain starts its build or asks to build it.", "On a plan whose card declared parts, that approves the plan as Approve and build would: call start_plan then, with changes for words sent when saving, never start_now on the build; start_plan drops a build the captain pressed Start on." and "Abandon files none."
   - Mark: moved (split in three, now for parts too; the captain chose that a saved plan's Start behaves as Approve and build on its card, so the saved build gives way to the chain).
4. prompt (first mate)
   - Before: Put up no other card for a declared step.
   - After: "put up no card for a step", in the first sentence above.
   - Mark: moved.
5. prompt (first mate)
   - Before: In the approval's turn the first mate files every piece the plan names, the last included, each in its named project; a piece whose steps come later (a plan per part) is filed on request now, blocked by the existing steps; each later step joins its blockers when filed.
   - After: For a plan whose card declared no parts, in the approval's turn the first mate files every piece the plan names, the last included, each in its named project; a piece whose steps come later (a plan per part) is filed on request now, blocked by the existing steps; each later step joins its blockers when filed.
   - Mark: kept (scoped to plans start_plan does not file; the Common workflows guide's pieces line is scoped the same way).
6. tool update_task · start_steps
   - Before: On an approved plan's key: each step its card declared for the captain becomes its own task with its own card.
   - After: tool update_task · start_plan: "On an approved plan's key: files every part and step its card declared, with each link, in one write, and answers each key and when it starts; a second call files nothing new."
   - Mark: moved.
7. tool update_task · start_steps
   - Before: Answers their keys for the pieces' blocked_by; a second call files nothing new.
   - After: "answers each key and when it starts; a second call files nothing new", in start_plan's description; the pieces' blocked_by is now filed by the call itself.
   - Mark: moved.
8. prompt (planner, answer tasks)
   - Before: A plan card names each step only the captain alone can give, such as a purchase, an account or a request in their name, in required_actions as a merge card does, never a step the crew can do, and says which parts a step needs done first; approval makes each its own task with its own card, so put up no card of your own for one.
   - After: The same sentence without "and says which parts a step needs done first", followed by: "A step's prerequisites name the parts it needs done first, a part filed only for some answers carries when, and the careful question's values are part ids."
   - Mark: moved (which parts a step needs is now named in its prerequisites).
