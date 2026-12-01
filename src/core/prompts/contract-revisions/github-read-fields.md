# A GitHub read may keep only some fields

INF-7454, filed from an outside intake send task: GitHub's REST API answers an issue, a comment or a run with the words its authors wrote beside its facts, so a task that must read an item's state, labels and author without a stranger's words reaching it had no way to.
A crewmate's `github_read` now takes an optional `fields` parameter, dot paths such as `state`, `labels.name` or `user.login`, and a successful answer's body keeps only those, each list item its own; the parameter's own description is the one home of that rule.
What the gateway answers when a field matches nothing, when the answer is a refusal, and when a computer that runs work has an older home is said in those answers, not in the description.
The rule names no project: any task reading where its project lives may leave out the words it does not need.
The crewmate's fixed context grows by 60 tokens, from 25,079 to 25,139 on Pi and from 25,156 to 25,216 on Claude, under the 26,624 budget; the first mate's prompt, tools and wakes are unchanged.
