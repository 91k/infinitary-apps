# A crewmate splits independent homework into a program on its own

INF-7694, the plan "Compare different approaches to one ask", piece 1; the captain chose "Approve and build" after asking why a crewmate did not already start a program on its own when its goal needs a few distinct parts of homework.
It did not because nothing a crewmate reads before opening the skill said when: `start_program`'s description said only how, and the Programs crew skill's description line said only what it is. The skill's own "Use one when" line sits in its body, read only once the skill is opened, and names repeated or parallel work a script decides rather than independent parts each needing a crewmate. The only standing "when" was the first mate's Programs guide for five named asks.

What a crewmate is now told:

- `start_program`'s description says when as well as how: when the goal needs a few parts of work that need nothing from each other, each needing a crewmate of its own (questions to research, options to prototype or measure, areas to check, items to change), start one program for them instead of doing them one after another, then carry on with what they bring back; unless its brief asks for a program, one part, or parts that each build on the last, stay in the crewmate's own task, so a workflow, loop or migration the first mate's guide nudges is started as before.
- The Programs crew skill's description line says the same when, and the skill gains a sixth shape, Gather: one part for each in parallel, each with its own goal and result shape, returning the results for the starter to carry on with, and a branch only when one part's code is what ships.

What the first mate is told is unchanged: its Programs guide and its five nudges stay as they were.
Unchanged too: the bound and the card before a large program, no program inside a part, and parts delivering only a saved branch and a result.

Homes: the standing rule for when a crewmate starts a program on its own is `start_program`'s description, served only where the tool is; the skill's description line points to it in the same words, and its body keeps its existing guidance with the Gather shape added, outside every fixed context.
The description grows by about 90 tokens in the crewmate's fixed context where the tool is served (`tests/crewmate-fixed-context.test.ts`); the first mate's fixed context does not change.
The host adds no verdict: the crewmate judges whether its parts are independent, the script and the bound.
