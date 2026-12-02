import * as m from "@shared/i18n/messages.generated";
import { afterEach, expect, test } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import {
  ADDRESSES,
  button,
  gone,
  openDevices,
  selectDevice,
  shown,
  unansweredOf,
} from "./devicesTab";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

afterEach(async () => {
  await commands.ubuntuNowTrace("end");
});

// INF-7992's approved plan, and review INF-8139: an Ubuntu package computer's
// update from its Devices row is let go at its save's limit with nothing
// installed, and its row's Update now, answered through a password sudo did
// not take and one asked again after a drop, cuts the running turn there once
// with no wait, installs, and carries that turn on once after.
test("an Ubuntu computer's Update now from its row keeps its no-wait cut through both passwords asked again, and carries the turn on once", async () => {
  const { deviceId, password } = await commands.ubuntuNowTrace("start");
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:devices:list", () => commands.ubuntuNowTrace("devices"));
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", (watching) => ({
    state: watching ? "looking" : "off",
    user: null,
    macs: [],
  }));
  // Each question the home answered, so a reply can be read against the one it answers.
  const questions: { continues?: string }[] = [];
  bridge.answer("inf:devices:update", async (...args) => {
    const answered = (await commands.ubuntuNowTrace("update", ...args)) as { continues?: string };
    questions.push(answered);
    return answered as never;
  });
  // The home pushes its list as each step changes it, as `Computers.emit` does.
  const pushList = async () => bridge.push("inf:devices", await commands.ubuntuNowTrace("devices"));
  const observed = () => commands.ubuntuNowTrace("observed");
  const row = `[data-device-row="${deviceId}"]`;
  const form = `[data-worker-update="${deviceId}"] [data-device-password-question]`;
  /** Answers the password form once shown, and gives what the question it answered named. */
  const answer = async (typed: string) => {
    const question = await shown(form);
    const continues = questions.at(-1)?.continues;
    await userEvent.type(question.querySelector("input") as HTMLInputElement, typed);
    await userEvent.click(button(question, "Update"));
    await gone(form);
    return continues;
  };
  const asked = { packageFallback: true, connection: true };
  /** The last update the row asked the home, read the moment it is sent. */
  const lastAsked = () => bridge.requests("inf:devices:update").at(-1);
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await selectDevice(deviceId);

  // Update: the password first, then its save waits on the running call there.
  await userEvent.click(
    button(await shown(row), m.settingsDevicesMatchNamed({ device: "Mac mini" })),
  );
  await answer(password);
  await expect.poll(async () => (await observed()).saveOrders).toBe(1);
  // Its limit passes: the update is let go, nothing is sent or installed, and the turn goes on.
  await commands.ubuntuNowTrace("limit");
  await expect.poll(async () => (await observed()).rows, { timeout: 10_000 }).toEqual([]);
  expect(await observed()).toMatchObject({
    orders: 0,
    installed: false,
    app: "0.1.20",
    requests: 1,
  });
  await pushList();

  // Update now from the row, answered with a password sudo does not take.
  await userEvent.click(await shown(`[data-device-update-now="${deviceId}"]`));
  await answer("not the password");
  expect(lastAsked()).toEqual([deviceId, { ...asked, password: "not the password", now: true }]);
  await expect.poll(async () => (await observed()).orders, { timeout: 10_000 }).toBe(1);
  // Cut from here, with no save asked there: the turn's carry-on row waits for the update.
  expect(await observed()).toMatchObject({
    saveOrders: 1,
    installed: false,
    requests: 1,
    rows: ["turn-resumed"],
  });

  // Answered again, the install there is held, and the connection drops under it.
  const reasked = await answer(password);
  expect(reasked).toEqual(expect.any(String));
  expect(lastAsked()).toEqual([deviceId, { ...asked, password, now: true, continues: reasked }]);
  // Read once its install is sent there, or its save asked there instead, so a lost cut fails on its mode.
  await expect
    .poll(
      async () => {
        const seen = await observed();
        return seen.holding || seen.saveOrders > 1;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  expect(await observed()).toMatchObject({ saveOrders: 1, holding: true });
  await commands.ubuntuNowTrace("drop");
  await shown(form);
  await commands.ubuntuNowTrace("release");
  expect(await observed()).toMatchObject({
    orders: 2,
    saveOrders: 1,
    installed: false,
    requests: 1,
  });

  // Answered a third time, it installs with no wait and comes back on this Mac's version.
  const dropped = await answer(password);
  expect(dropped).toEqual(expect.any(String));
  expect(dropped).not.toBe(reasked);
  expect(lastAsked()).toEqual([deviceId, { ...asked, password, now: true, continues: dropped }]);
  await expect
    .poll(
      async () => {
        const seen = await observed();
        return seen.outcome !== undefined || seen.saveOrders > 1;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  expect(await observed()).toMatchObject({ saveOrders: 1 });
  expect(await observed()).toEqual({
    orders: 3,
    saveOrders: 1,
    installed: true,
    app: "0.1.29",
    // One turn before the cut, and one that carries it on after the update.
    requests: 2,
    rows: [],
    outcome: "Picked the footer up again.",
    carriedOn: true,
    holding: true,
  });
  // Update, then Update now and each of its three password answers, every one
  // with no wait, and each answer to a question asked again naming that question.
  expect(bridge.requests("inf:devices:update")).toEqual([
    [deviceId, asked],
    [deviceId, { ...asked, password }],
    [deviceId, { ...asked, now: true }],
    [deviceId, { ...asked, password: "not the password", now: true }],
    [deviceId, { ...asked, password, now: true, continues: reasked }],
    [deviceId, { ...asked, password, now: true, continues: dropped }],
  ]);
  expect(unansweredOf(bridge)).toEqual([]);
}, 30_000);
