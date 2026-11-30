A batch's record adds `BatchRebuild.practice`, marking a crewmate told to rebuild while its change waited in line, on a practice version of the next batch or on the default branch.
It adds `BatchRebuild.earlier`, the versions that task was told before, with the changes each carried.
It adds `BatchRecord.practiced`, the refs outside the project's branches where a practice version was published and not yet deleted.
An older side ignores all three fields, so it reads such a tell as an ordinary one and leaves those refs in place.
