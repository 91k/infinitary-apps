import { describe, expect, it } from "vitest";
import {
  declaredRequiredActionsSchema,
  newRequiredActionsSchema,
  requiredActionsSchema,
} from "./requiredActions";

const saved = {
  id: "enter-sign-in-code",
  title: "Enter your sign-in code",
  target: "Your phone",
  consequence: "The account stays unlinked until you confirm it.",
  instructions: ["Open the confirmation message and enter its code."],
  criterion: "The service confirms the account is linked.",
  prerequisites: [],
  completion: { kind: "manual", label: "I entered it" },
};
const reason = "The service sends the code to your phone, which the crew cannot read.";

// The captain started finding 4 of INF-8062: a new step explains what the crew lacks;
// an old saved step still opens without an explanation.
describe.each([
  ["card declaration", declaredRequiredActionsSchema],
  ["change story", newRequiredActionsSchema],
])("a new %s", (_name, schema) => {
  it("refuses to hand over a step without one short reason", () => {
    for (const whyOnlyYou of [
      undefined,
      " \t ",
      `${reason}\nEnter it now.`,
      `${reason} The crew cannot read messages on your phone.`,
    ]) {
      expect(schema.safeParse([{ ...saved, whyOnlyYou }]).success).toBe(false);
    }
    expect(schema.parse([{ ...saved, whyOnlyYou: ` ${reason} ` }])[0]?.whyOnlyYou).toBe(reason);
  });
});

it("keeps a historical action readable without inventing a reason", () => {
  expect(requiredActionsSchema.parse([saved])).toEqual([saved]);
});
