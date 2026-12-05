import { type DeviceView, deviceViewSchema } from "@shared/devices";
import { invokeContract } from "@shared/ipc";
import {
  remoteLoginPasswordQuestionSchema,
  remoteLoginUpdateOptionsSchema,
} from "@shared/remoteLogin";
import { expect, it } from "vitest";
import { z } from "zod";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// A computer's crew work saved before its update shows on its row
// (`work-update-saving`). A desktop from before reads a device strictly, so it
// is never answered or pushed the new field and keeps reading the list; a view
// naming the change reads it.
it("leaves a device's updateWork out of the list for a view without the change", async () => {
  const mini: DeviceView = {
    id: "mini",
    kind: "mac",
    name: "Mac mini",
    pairedAt: 1_000,
    inReach: true,
    runs: ["website"],
    updateWork: { state: "saving", tasks: ["Fix the footer"] },
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:devices:list") return [mini];
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: [] });
  const current = await connectClient(grant, { changes: ["work-update-saving"] });
  const olderList = z.array(deviceViewSchema.omit({ updateWork: true }));
  const { updateWork: _work, ...without } = mini;
  expect(olderList.parse(await older.invoke("inf:devices:list", []))).toEqual([without]);
  expect(await current.invoke("inf:devices:list", [])).toEqual([mini]);
  at.events.emit("inf:devices", [mini]);
  const pushed = await older.push((push) => push.channel === "inf:devices");
  expect(olderList.parse(pushed.payload)).toEqual([without]);
  expect((await current.push((push) => push.channel === "inf:devices")).payload).toEqual([mini]);
  await older.close();
  await current.close();
});

// A computer's update its save's limit let go shows on its row with Update now
// (`update-save-limit`, INF-7992). A view from before reads a device strictly,
// so it is never sent the new field; a view naming the change reads it.
it("leaves a device's updateLetGo out of the list for a view without the change", async () => {
  const mini: DeviceView = {
    id: "mini",
    kind: "mac",
    name: "Mac mini",
    pairedAt: 1_000,
    inReach: true,
    runs: ["website"],
    updateLetGo: { tasks: ["Watch the checks"] },
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:devices:list") return [mini];
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: ["work-update-saving"] });
  const current = await connectClient(grant, {
    changes: ["work-update-saving", "update-save-limit"],
  });
  const olderList = z.array(deviceViewSchema.omit({ updateLetGo: true }));
  const { updateLetGo: _letGo, ...without } = mini;
  expect(olderList.parse(await older.invoke("inf:devices:list", []))).toEqual([without]);
  expect(await current.invoke("inf:devices:list", [])).toEqual([mini]);
  await older.close();
  await current.close();
});

// Review INF-8139: a password the package route asks again past its save names
// itself (`continues`, `update-save-limit`). A desktop that takes the package
// route but not that change reads the question strictly, so it is answered the
// question it knows, and its answer saves as Update does; a view naming the
// change reads the name to send back.
it("leaves a password question's continues out for a view without update-save-limit", async () => {
  const question = {
    asks: "password" as const,
    address: "Ubuntu box",
    for: "update" as const,
    deviceId: "box",
    connection: true as const,
    wrong: true as const,
    continues: "5f0c2a8e-3b1d-4c5e-9a7f-1e2d3c4b5a69",
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:devices:update") return question;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, {
    changes: ["work-update-saving", "package-install-order"],
  });
  const current = await connectClient(grant, {
    changes: ["work-update-saving", "package-install-order", "update-save-limit"],
  });
  const olderQuestion = remoteLoginPasswordQuestionSchema.omit({ continues: true });
  const asked = ["box", { password: "not the password", packageFallback: true, connection: true }];
  const { continues: _continues, ...without } = question;
  expect(olderQuestion.parse(await older.invoke("inf:devices:update", asked))).toEqual(without);
  expect(await current.invoke("inf:devices:update", asked)).toEqual(question);
  await older.close();
  await current.close();
});

// Review INF-8024: an older home reads `inf:devices:update`'s options strictly,
// as this contract does without `now`, so it refuses Update now before anything
// runs there rather than taking it as an ordinary Update; that Update's request,
// which carries no `now`, reads there as before.
it("is refused Update now by an older home, which still takes an ordinary Update", () => {
  const current = invokeContract["inf:devices:update"].request;
  const olderOptions = remoteLoginUpdateOptionsSchema.omit({ now: true });
  const older = z.tuple([current.def.items[0], olderOptions.optional()]);
  const password = { password: "correct horse" };
  expect(older.safeParse(["mini", { ...password, now: true }]).success).toBe(false);
  expect(older.safeParse(["mini", { now: true }]).success).toBe(false);
  expect(older.parse(["mini", password])).toEqual(["mini", password]);
  expect(older.parse(["mini"])).toEqual(["mini"]);
  expect(current.parse(["mini", { ...password, now: true }])).toEqual([
    "mini",
    { ...password, now: true },
  ]);
});
