# Update save limit

An update's save of the crew's work is let go once it passes its limit, and Update now takes the update with no wait.
`inf:update:install` takes an optional `{ now: true }`, Update now; a home without the change refuses that argument, and the view's Update now says the install did not start.
`inf:devices:update` takes an optional `now: true` among its options, Update now on a computer that runs work; a home without the change refuses `now`, since its options are strict, so a view asks it only on a row or card whose `updateLetGo` that home sent, which a home without the change never sends.
`UpdateStatus.work` gains an optional `until`, when the save's limit passes, and `UpdateStatus` an optional `letGo`, naming the tasks still running when its save let the update go; a view without the change shows neither.
`DeviceView.updateWork` gains the same optional `until`, and `DeviceView` an optional `updateLetGo`; a view without the change shows neither.
A card's open effect on Devices gains an optional `updateNow`, the computer Update now updates on arrival; a view without the change opens Devices and updates nothing.
`inf:update:hold` takes an optional second argument, the install's options with `now`, and its answer an optional `letGo`; a first mate without the change refuses the argument, and a window asks it with `now` only once that first mate's answer named a `letGo`.
`HomeUpdate` gains an optional `until` on its saving step and an optional `letGo` on its offered step, and `inf:home-update:install` an optional argument, the install's options with `now`; a view without the change shows neither and asks the install bare, and a home without the change sends neither, so a view never asks it with an argument.
The `update` kind of `inf:own-window:ask` gains an optional `now: true`; a window without the change refuses it, and a first mate sends it only for an install asked with `now`.
A password question that `inf:devices:update` asks again past the update's save gains an optional `continues`, and `inf:devices:update` an optional `continues` among its options, which a view sends back only with the answer to that question; a home without the change never asks it, so a view never sends it there, and a view without the change is answered the question without it, so its answer saves as Update does.
