import { packageUpdateAddressQuestionSchema } from "@shared/remoteLogin";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// The review of the package install order: an update's question for the
// address now carries the line that updates the package by hand
// (`package-install-order`), and a view from before reads that question
// strictly, so it is answered the question it knows; a view naming the
// change reads the line.
it("leaves the line by hand out of an update's address question for a view without the change", async () => {
  const line = "curl -fsSL https://example.invalid/infinitary.deb -o /tmp/i.deb";
  const question = { asks: "package-address" as const, line, lineUbuntu: true as const };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:devices:update") return question;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["package-install-order"] });
  const olderQuestion = packageUpdateAddressQuestionSchema.omit({ line: true, lineUbuntu: true });
  const asked = ["device-1", { packageFallback: true }];
  expect(olderQuestion.parse(await older.invoke("inf:devices:update", asked))).toEqual({
    asks: "package-address",
  });
  expect(await current.invoke("inf:devices:update", asked)).toEqual(question);
  await older.close();
  await current.close();
});
