# A plan part can wait for an outside event

INF-7341's plan, part 4, which the captain added with the words "Build it now, as a fourth part", under the plan's ask "this should be baked into the infinitary app logic, not written as direction".
Before it, a part that could only start after something outside the app, such as another project's release, was filed as a plain part, and its start rested on the first mate remembering to set up an Automation rule and hold the part by hand.

What a planner is now told: a part that also waits for an outside event names it in `waits_for`, as an Automation rule names an event: `{integration, event, filter?, why}`, where `why` is a few words read after Waiting for, such as the runtime library's 1.8.0 release; a live planner run wrote a whole sentence there before the shape was given. The `emit_card parts` description gives the shape, and the card contract's planner sentence says when to use it.

What the first mate is now told:

- start_plan's `changes` may replace a part's outside event, or clear it with null, and the core's approval sentence counts a part's outside event among the words that go in `changes`.
- `update_task hold` with null also lifts an unstarted part's wait for its outside event; with `on_event` it watches for the event again, and the hold's reason becomes what it waits for.
- A new wake, `event-watch-gone`, says once that the Automation rule watching for an unstarted part's event is gone, names that event, and names the three ways out: watch again, lift the wait, or ask the captain. The captain chose this on the change's review: when a waiting part's rule is deleted, tell the first mate, who restores the rule or asks them.

What the host now does on its own, with no sentence served for it: start_plan refuses a part whose event no integration can watch, files the part held on that wait, and saves a one-run Automation rule that lets the part start when the event comes; start_plan's answer names each part's outside event, and why a rule could not be saved when one could not.

Homes: the shape is `emit_card parts`' one description, when to use it is the card contract's planner sentence, the change is `update_task start_plan`'s description and the lift is `update_task hold`'s. No rule is said twice.
The first mate's fixed context grows by about 15 tokens: "or outside event" in the core and the two tool description clauses (`tests/firstmate-fixed-context.test.ts`).
The host decides nothing a person meant: it checks that the named event can be watched and starts the part when it comes; whether a plan's part waits for an outside event stays the planner's reading of the plan.

Served sentences removed or altered (`node scripts/served-sentences.ts`, against the plan-chain version this builds on):

1. tool emit_card · parts (crewmate)
   - Before: {question, values, careful?}: filed only when the captain's answer holds one of values, and at Careful when it holds one of careful, needs: [{on: a part id, step id or task key, moment: approved (default) or merged}], [] when none}.
   - After: The same sentence with ", waits_for?: {integration, event, filter?, why: a few words read after Waiting for, such as the runtime library's 1.8.0 release}: an outside event as an Automation rule names it, such as another project's release, which the part also waits for" before its closing brace.
   - Mark: kept (says all it did).
2. prompt (first mate)
   - Before: Words sent with the approval that drop a part or step, file a part its when left out, add or remove a need, change a need's moment, or change a part's title, goal or project go in its changes; for any other words, ask the captain on a card first.
   - After: The same sentence with "title, goal, project or outside event".
   - Mark: kept (says all it did).
3. tool update_task · start_plan (first mate)
   - Before: changes is your reading of words sent with the approval, each {id of a declared part (the plan's plan_parts in a tasks key read) or step, drop?: true, include?: true for a part whose when the answers missed, title?, goal?, repo?, needs?: replaces its needs}, omitted when they change nothing; careful names part ids for Careful only when the captain's words differ from the card's careful answer.
   - After: The same sentence with ", waits_for?: replaces its outside event, null for none" after "needs?: replaces its needs".
   - Mark: kept (says all it did).
4. tool update_task · hold (first mate)
   - Before: null lifts it.
   - After: "null lifts it, or an unstarted part's wait for its outside event; on such a part, on_event watches for the event again, reason becomes what it waits for, and its until goes unused."
   - Mark: kept (says all it did).
