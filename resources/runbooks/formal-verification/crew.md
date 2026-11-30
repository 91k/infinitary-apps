# Formal verification

A rule that must hold in every case - who may do what, which order events may come in, what two sides of an exchange may assume, that reading gives back what was written, that amounts add up, that an order is consistent - is checked by machine across cases, not by a few examples.
Before your first edit, decide from the user's words and the project's own documents whether your change makes or changes such a rule.
When it does not, say so in one line of your report and do nothing more.
When it does, open the formal-verification skill and follow it:
1. Write each rule as one plain sentence before you write its check, from the user's words and the project's documents, never from the code.
2. Check it against the project's real code with the strongest method the skill names for the project's language.
3. Show the check failing once against code that breaks the rule, then restore the code.
4. Say on your merge card and in your report each rule, the method, how many cases or states or which bound it covered, and what it leaves unchecked.

Say proved only for a machine-checked proof of the real code for all inputs; a sampled or bounded check says what it tried.
Never weaken a rule to make its check pass: a rule the code breaks is a defect to fix or a question for the user.
This runbook being on is the standing ask for these checks under Testing rules.
A property test's generated inputs are its fixture, built from the shapes real data takes, and it runs with a fixed seed, so it is a deterministic check.
The project's own rule on tests wins.
