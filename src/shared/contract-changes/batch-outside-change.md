# A batch names an outside pull request it carries

A change in a project's merge batch adds the optional `fork`, the repository an outside pull request comes from (`batchChangeSchema`, `src/shared/batches.ts`), wherever a batch's line, open batch or held batch is read.
A view from before ignores the field and shows the change as any other batch member.
A side from before neither writes nor reads it.
A change left out of its batch adds the optional `alone` (`batchLeftOutSchema`), true for an outside pull request left out because the project stopped allowing merge commits, which then merges on its own.
A view from before ignores it and shows that change left out with its reason.
