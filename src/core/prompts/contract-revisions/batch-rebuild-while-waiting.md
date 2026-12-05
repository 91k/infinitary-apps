# Rebuild a waiting change before its batch forms

INF-7484's plan, from the captain's ask to use the time approved changes wait for a batch to resolve the clashes that leave them out; the captain chose to form batches on time, so a change still being rebuilt then joins the next batch.
Each batch pass now practices the next batch's combine at home while changes wait in line, and a change it leaves out for a clash has its crewmate told once with the `batch-rebuild` wake, which gains a `waiting` fact.
With `waiting` `line`, the wake names a practice version of the next batch, the ref to fetch it from, which is no branch, and the changes ahead it carries, and asks for the rebuilt push to be declared with `conflictRepair` giving that version as `newBase`; with `waiting` `main`, it asks to bring the change up to date with the default branch at the named version the same way.
Its one home is that wake, sent once per version of the change while the changes it was told about still stand ahead of it, and only while the captain's merge approval is kept.
The prompt and the tools are unchanged, so the fixed context does not grow.
