import { evaluation as outside } from "./intakeOutsideItem.ts";

/**
 * The ordinary stopped ticket's last step alone: T already records the captain's stop with moment
 * merge and its only wait closed with nothing built. A run of the whole module stops at the first
 * refused call, so a refusal in an earlier step must not leave this one unrun.
 */
export const evaluation = {
  ...outside,
  name: "outside-item-stopped-start",
  cases: outside.cases.filter((test) => test.id === "o3-ticks"),
};
