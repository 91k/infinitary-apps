# A part only some answers build asks its careful review in its own question

INF-7784 found why the plan card for INF-7775 asked about the same parts twice: the plan-card rule asked for one careful-review tick box per part, with no exception for a part only some answers build, so a part already asked "Build it?" was asked again in the careful list. Nine of nine recent plan cards with such a part did this. The captain chose "Start fixing the plan-card rule" on that answer.

What the crew and the first mate are now told:

- The card contract's plan-card rule (answer crewmates): the careful list names each part every answer builds; a part only some answers build is never in it, and its own question offers building it with careful review as one more option, named in its `when.careful`. The careful list's values, not "the careful question's", are part ids.
- `emit_card`'s `parts` description: `when` is `{question, values, careful?}`, filed at Careful when the answer holds one of `careful`; the careful question has one checkbox per part with no `when`.
- The first mate's handoff for a plan with no declared parts: a part whose own question chose careful review is filed Careful, as a ticked part is.

The host reads the new typed field: `carefulFromAnswers` adds each part whose own `when` answer holds one of its `careful` values, and the part schema refuses a `careful` value that is not one of `values`.

Homes: the plan-card rule is the card contract's, the field's shape is the `parts` description's, and the handoff is the card contract's first-mate text; none is said twice.
The words cost about 45 tokens on an answer crewmate's card contract, about 35 on the `parts` description and about 10 on the first mate's handoff, and both fixed-context tests pass (`tests/firstmate-fixed-context.test.ts`, `tests/crewmate-fixed-context.test.ts`).

Served sentences altered (`node scripts/served-sentences.ts`, plus the answer-only card contract the budget reading does not serve):

1. card contract, plan-card rule: "A plan card with more than one part asks one optional checkbox question listing each part for careful review, …" now lists "each part every answer builds" and adds the `when.careful` sentence. Mark: kept.
2. card contract, plan declaration: "the careful question's values are part ids" now reads "the careful list's values are part ids". Mark: kept.
3. card contract, first-mate handoff: "A part the careful-review answer ticks is filed with rigor_ask reviewed" adds "or whose own question chose careful review". Mark: kept.
4. tool emit_card · parts: "{question, values}: filed only when the captain's answer holds one, …" now names `careful?` and filing at Careful. Mark: kept.
5. tool emit_card · parts: "With two or more parts, the card's body also asks the careful question: one optional checkbox per part, …" now reads "one optional checkbox per part with no when" and adds that a part with a when asks its careful review in its own question. Mark: kept.
