# The first mate and crew choose their own words

INF-7783's plan, approved by the captain: the served text told every card author to write for someone who has never opened a terminal and to swap technical terms for plainer ones, so cards avoided words such as tokens or cache miss that a technical reader expects.
The first mate and crew now write in the words they judge clearest for the captain, technical terms included; the app's own fixed words keep the design skill's vocabulary.

- The core (`CARD_AUTHORING`): the say-instead sentence, its technical-name sentence and the coined-term sentence are gone. Two habits that rode inside them stay, said once: file means the backlog and start means now or with its moment, offering both for each proposed task; a key or a file path sits in mono. The five sentence habits stay as they were.
- The first mate's prompt: its closing sentence no longer asks for card vocabulary.
- A wake: the review question rules (`REVIEW_CARD_RULES`) no longer ask for plain words or forbid a file or code name in a question's legend; the slow-app and automation-looks-failing wakes no longer ask for plain words.
- The pull request comments runbook no longer asks for plain words in a question's legend.
- The reader check, a decision use the captain turns on, asks two readings instead of four: clear sentences and effect stated.

The fixed context shrinks by about 300 tokens for every first mate and crewmate turn.

Removed or altered served sentences, from `node scripts/served-sentences.ts`, for both the first mate and the crewmate prompt:

1. "Card copy is written for someone who has never opened a terminal, in the words they use about their own project: ... say what could not be done." Dropped, apart from two parts moved: "file for the backlog, start for now or with its moment, offering both for each proposed task" moved to "Say file only for the backlog and start for now or with its moment; a decision proposing new tasks offers both for each."; "in mono (a PR number, a key, a file path)" moved to "A key or a file path sits in mono." and the pull request link rule, which already puts a PR number in mono.
2. "A technical name appears only where the person chose it (a model, a provider, a plan), in mono (a PR number, a key, a file path) or inside <details>; its sentence never needs it." Dropped, apart from the mono part moved as above.
3. "Explain a project's coined term in plain words on first use, or replace it with them." Dropped.
4. First mate only: "... using the tools' answers and card vocabulary; ..." Dropped "and card vocabulary"; the rest is kept.
