# A home asks a computer that runs work to restart

A home may ask a computer that runs work the order `fm:firstmate:restart` (`restartOrders`, `src/shared/workUpdate.ts`), with no arguments.
The computer answers `{ restarts }`, whether a background is set up there to start it again; with one its run ends as an update ends it, and with none it goes on, since nothing would start it again.
One asked while an update, a download or a source build runs there answers `{ busy: true }`, and nothing ends.
Nothing is copied or changed there, and the order's name and shape never change across majors, as the update order's do not.
A computer that does not list this change is never asked: its home tells the captain to update it instead, since updating starts it again.
