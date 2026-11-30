# A merged task's read gives its first tag

Part 2 of the captain's approved plan to record the first release of all merged work, built from its Approve and build.
A merged or landed task's `tasks` read now gives `first_tag`: the earliest tag in the project folder whose history holds the merge commit, ordered by the tagged commit's date, or null.
The host works it out with git at each read and stores nothing, so no model runs to fill it and it cannot go stale.
A tag is only what a project tagged, so `first_tag` sits beside `first_release` and does not replace it here; a later part of the plan retires `first_release`.

The `tasks` query takes a new `tag` parameter.
On a keyed read it is a regular expression, and `first_tag` then names the earliest tag whose name matches, so a project tagging a desktop and a phone app can ask for one product's tag.
An expression that does not compile, or a `tag` without a key, is refused in the answer.

Each rule this revision adds names its one home:

- What `tag` takes, that it applies to a keyed read and what `first_tag` then names, is the `tag` parameter.
- The refusals for a missing key or an expression that does not compile are the query's answers.

The new parameter's description adds about 25 tokens to the fixed context.
