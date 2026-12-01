import { expect, it } from "vitest";
import { CrewTurn } from "./crewTurn";

// The session audit requires resending the unread prompt, not a steer the model consumed.
it("keeps prompt rows separate from steers carried in the same turn", () => {
  const turn = new CrewTurn("idle");
  turn.begin([28]);
  turn.carrySteer([29], "Check the navigation too.");
  expect(turn.promptRows()).toEqual([28]);
  expect(turn.takeUnheard([])).toEqual([]);
  expect(turn.takeRows()).toEqual([28, 29]);
});
