A plan part may carry `review`: its planner's reason to recommend a careful review, which ticks that part's careful box on the card's "When each part and step starts" rows.
A new plan card no longer declares `when.careful`; a card saved with it still files that part at Careful when its answer holds one of those values.
An older side drops `review` and draws no careful box on the rows, so its card asks careful review only as its planner wrote it.
A kept plan chain may carry `rowTicks` when its card drew the careful ticks, and start_plan then reads careful review from their answer alone; a chain kept without it, older or of one part, is read as before.
