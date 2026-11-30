# A computer being restarted reads restarting

A device on the home's list may carry `restarting: true` beside `updating: true` while the home follows that computer's restart, from its crew's pause until it says hello again or three minutes go by unheard (`DeviceView.restarting`, `src/shared/devices.ts`).
A task's place, a computer's sign-ins reading and a computer a placement compared may carry the same `restarting: true`, so every place that names the computer says restarting rather than updating or out of reach.
A view whose hello does not list this change is sent the device list without `restarting`, since it reads a device strictly, and says updating there as for an update.
A view from before ignores `restarting` on a task's place, a sign-ins reading and a placement's computer, and says updating there as for an update.
