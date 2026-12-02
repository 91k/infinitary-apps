# A planner checks its plan's fit and folds it under How this fits

INF-7809's finding 2 showed plan cards going up without a word on how the plan sits beside what the project already does, work merged or under way, and the captain's earlier choices: the captain had to ask, as on INF-7706's batch plan, whose fit turned up a piece that undid one of his earlier choices. On INF-7809's card the captain wrote on its How this fits line: "this should be hidden in an expand". INF-7851 planned the rule as a separate plan, and the captain chose "Approve and build" on it.

What the crew is now told:

- The card contract's plan-card rule (answer crewmates only): before a plan card goes up, its planner checks the plan against what the project does now, work merged or under way on the same part (closed tasks included, found by several of the ask's words and their synonyms) and the captain's earlier choices there, in a few searches. Every plan card folds the result in a closed `<details>`, its first folded part after the questions, whose `<summary>` reads "How this fits" in the captain's language, a few lines kept current on each revision: what already exists, each closest related task by key with its state, each earlier choice the plan keeps or changes, or the searches that found nothing. A finding that changes the captain's decision is in the open too: an ask already met leads the card, and a plan that would undo an earlier choice asks about it in its own question, naming the card where it was made.

Home: one part of the card contract's handoff read by `answer`, after the part on steps only the captain can give. It reaches every planner in its brief, with Common workflows on or off; the first mate's text and every other crewmate's text are unchanged.
The search clause was added after the plan fit evaluation's live run, where a planner that searched only two of the ask's words and only live tasks missed merged work that met most of the ask.
The placement and the few lines naming the closest tasks follow INF-7851's approved plan, which put How this fits first among the folded parts and kept it short; the independent review found two live-run cards that put another fold first.
The words cost about 250 tokens on each answer task's brief, which no fixed-context budget counts; the first mate's and the crewmate's fixed context do not grow.

No host check reads the part: the card checks read shape, never words, and the label is in the captain's language. Whether two pieces of work overlap is the planner's judgment.

Served sentences altered (`node scripts/served-sentences.ts`): none for the crewmate or the first mate; the new part adds sentences only to the answer-only card contract, which the budget reading does not serve.
