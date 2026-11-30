Secrets gains Allow for this task (docs/secrets.md, "Allow for this task").
The Secrets view gains the optional `allowances`, each task's allowance by id, program name, secrets and task, and a history item gains the optional `forTask: true` for a run an allowance covered.
A new Secrets action, `end-allowance`, ends one allowance by its id.
A view without this change reads the Secrets view without the new fields, and never sends the action.
A home without this change sends no `allowances`, so a newer view shows no End access button and never sends the action to it.
