import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { JoinedHome } from "@core/devices/joinedHome";
import { joinHome } from "@core/helper/join";
import { createClientTailscaleDialer } from "@core/tailscale/clientDialer";
import { expect, test } from "@playwright/test";
import { parsePairingLink } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { connectClient } from "../helpers/connectionClient";
import { writeTailscaleStandIn } from "../helpers/tailscaleStandIn";
import { ask, linkInTab, openDevices, selectDevice } from "./deviceFixtures";
import { type HelperRun, startHelper } from "./helperRun";
import { launchApp } from "./launch";
import { pressKey } from "./windowKeys";

/**
 * Built-in Tailscale in Settings -> Devices (INF-9620 part 1):
 * - Off by default.
 * - Keyboard-accessible switch turns it on, shows Tailscale sign-in, then
 *   account, device name, key expiry, and MagicDNS/HTTPS console warning.
 * - Pairing links carry its Tailscale address while on and drop it when off.
 * - A paired device arriving over the built-in Tailscale channel reads
 *   "reached over Tailscale as <name>".
 * - First mate app_change for device-tailscale raises the consent card.
 */
test("built-in Tailscale switch, sign-in, link address, caller label, and first-mate consent card", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-"));
  const triggerFile = join(scratch, "signed-in.flag");
  const peerListenFile = join(scratch, "peer-listen.txt");
  const standIn = writeTailscaleStandIn(scratch, {
    initialState: "NeedsLogin",
    signInTriggerFile: triggerFile,
    peerListenFile,
    account: "alex@example.com",
    dnsName: "infinitary-studio.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.42"],
    keyExpiry: "2027-06-15T00:00:00Z",
    magicDnsEnabled: false,
    httpsEnabled: false,
    caller: {
      nodeName: "alex-iphone",
      dnsName: "alex-iphone.tail1234.ts.net",
      loginName: "alex@example.com",
      tailscaleIP: "100.64.0.99",
    },
  });

  const app = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_TAILSCALE_BIN: standIn },
  });
  try {
    const { page } = app;
    await openDevices(page);

    const tsRow = page.locator('[data-device-way="tailscale"]');
    await expect(tsRow).toBeVisible();
    await expect(tsRow).toHaveAttribute("data-on", "no");

    // Toggle on via keyboard (focus + Space on the switch).
    const toggle = tsRow.getByRole("switch", { name: "Built-in Tailscale" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await pressKey(toggle, "Space");

    // Needs login -> Sign in button appears.
    await expect(tsRow.locator("[data-tailscale-sign-in]")).toBeVisible();

    // Complete stand-in sign-in -> Running with account, name, expiry, and DNS/HTTPS warning.
    writeFileSync(triggerFile, "ok", "utf8");
    await expect(tsRow).toHaveAttribute("data-on", "yes");
    await expect(tsRow).toContainText("infinitary-studio.tail1234.ts.net");
    await expect(tsRow).toContainText("alex@example.com");
    await expect(tsRow).toContainText("2027");
    await expect(tsRow.locator("[data-tailscale-dns-warning]")).toBeVisible();
    await expect(tsRow.locator("[data-tailscale-console]")).toBeVisible();

    // Pairing link carries the built-in Tailscale address while on.
    await page.locator('[data-device-add="mac"]').click();
    await page
      .getByRole("button", { name: "Paste a link into Infinitary there", exact: true })
      .click();
    const link = (await linkInTab(page).textContent()) ?? "";
    const parsed = parsePairingLink(link);
    const offered = [parsed.at, ...(parsed.also ?? [])];
    expect(offered.some((addr) => addr.startsWith("100.64.0.42:"))).toBe(true);

    // Pair a device and connect through the stand-in Tailscale forwarder -> "reached over Tailscale as alex-iphone".
    const peerAddr = readFileSync(peerListenFile, "utf8").trim();
    const grant = await claimLink(
      link,
      { kind: "mac", name: "Alex iPhone", system: "ios" },
      {
        target: { address: peerAddr },
      },
    );
    const conn = await connectClient({ ...grant, at: peerAddr });
    try {
      const row = await selectDevice(page, grant.deviceId);
      await expect(row).toContainText(m.settingsDevicesReachedTailscaleAs({ name: "alex-iphone" }));
    } finally {
      await conn.close();
    }

    // Toggle off via keyboard -> stops helper and removes Tailscale address from new links.
    await page.locator('[data-device-select="this-mac"]').click();
    await pressKey(toggle, "Space");
    await expect(tsRow).toHaveAttribute("data-on", "no");

    // Verify a new pairing link no longer carries the Tailscale address once off.
    await page.locator('[data-device-add="mac"]').click();
    await page
      .getByRole("button", { name: "Paste a link into Infinitary there", exact: true })
      .click();
    const offLink = (await linkInTab(page).textContent()) ?? "";
    const offParsed = parsePairingLink(offLink);
    const offOffered = [offParsed.at, ...(offParsed.also ?? [])];
    expect(offOffered.some((addr) => addr.startsWith("100.64.0.42:"))).toBe(false);

    // First mate app_change for device-tailscale raises the consent card (never mutates directly),
    // and pressing Turn on Tailscale opens Devices and turns the switch on.
    await page
      .getByRole("button", { name: "Back", exact: true })
      .click()
      .catch(() => {});
    await ask(page, "device-tailscale", { enabled: true });
    const turnOnButton = page.getByRole("button", { name: "Turn on Tailscale", exact: true });
    await expect(turnOnButton).toBeVisible();
    await turnOnButton.click();
    await expect(tsRow).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(tsRow).toHaveAttribute("data-on", "yes");
  } finally {
    await app.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("controlling computer shows distinct Tailscale row for this computer and signs in separately from the home", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-view-"));
  const triggerFile = join(scratch, "air-signed-in.flag");
  const airStandIn = writeTailscaleStandIn(scratch, {
    initialState: "NeedsLogin",
    signInTriggerFile: triggerFile,
    account: "alex@example.com",
    dnsName: "infinitary-macbook-air.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.55"],
    keyExpiry: "2027-08-20T00:00:00Z",
    magicDnsEnabled: true,
    httpsEnabled: true,
  });
  const proData = join(scratch, "pro");
  const airData = join(scratch, "air");
  const pro = await launchApp({
    userDataDir: proData,
    env: {
      INFINITARY_DEVICE_NAME: "MacBook Pro",
      INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
    },
  });
  let air: Awaited<ReturnType<typeof launchApp>> | null = null;
  try {
    const link = (await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" })))
      .link;
    const grant = await claimLink(link, {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: userInfo().username, uid: userInfo().uid },
    });
    new JoinedHome(join(airData, "joined")).join(grant, Date.now(), "MacBook Pro");

    air = await launchApp({
      userDataDir: airData,
      env: { INFINITARY_TAILSCALE_BIN: airStandIn },
    });
    const { page } = air;
    await openDevices(page);

    // Distinct row and switch label for this controlling computer vs the home computer.
    const localBox = page.locator("[data-local-tailscale]");
    await expect(localBox).toBeVisible();
    await expect(localBox).toContainText(m.settingsDevicesTailscaleThisComputerTitle());
    const localToggle = localBox.getByRole("switch", {
      name: m.settingsDevicesTailscaleThisComputerSwitch(),
    });
    await expect(localToggle).toHaveAttribute("aria-checked", "false");

    // Toggle this controlling computer's built-in Tailscale on via keyboard and complete sign-in.
    await pressKey(localToggle, "Space");
    await expect(localBox.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(triggerFile, "ok", "utf8");
    await expect(localBox.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(localBox).toContainText("infinitary-macbook-air.tail1234.ts.net");
    await expect(localBox).toContainText("alex@example.com");

    // Sign out from this controlling computer's built-in Tailscale device.
    await localBox.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(localBox.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );
    await expect(localBox.locator("[data-tailscale-sign-in]")).toBeVisible();
  } finally {
    await air?.close();
    await pro.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("home and controlling apps set built-in Tailscale for every connected desktop computer", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "inf-e2e-ts-remote-"));
  const workTrigger = join(scratch, "work-signed-in.flag");
  const airTrigger = join(scratch, "air-signed-in.flag");
  const workStandInDir = join(scratch, "work-bin");
  const airStandInDir = join(scratch, "air-bin");
  mkdirSync(workStandInDir, { recursive: true });
  mkdirSync(airStandInDir, { recursive: true });
  const workStandIn = writeTailscaleStandIn(workStandInDir, {
    initialState: "NeedsLogin",
    signInTriggerFile: workTrigger,
    account: "alex@example.com",
    dnsName: "infinitary-linux-box.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.61"],
    keyExpiry: "2027-08-20T00:00:00Z",
    magicDnsEnabled: true,
    httpsEnabled: true,
  });
  const airStandIn = writeTailscaleStandIn(airStandInDir, {
    initialState: "NeedsLogin",
    signInTriggerFile: airTrigger,
    account: "alex@example.com",
    dnsName: "infinitary-macbook-air.tail1234.ts.net",
    tailscaleIPs: ["100.64.0.62"],
    keyExpiry: "2027-08-20T00:00:00Z",
    magicDnsEnabled: true,
    httpsEnabled: true,
  });

  const proData = join(scratch, "pro");
  const airData = join(scratch, "air");
  const workUserData = join(scratch, "work-user");
  const workDataDir = join(workUserData, "work");
  mkdirSync(workDataDir, { recursive: true });

  const pro = await launchApp({
    userDataDir: proData,
    env: {
      INFINITARY_DEVICE_NAME: "MacBook Pro",
      INFINITARY_JOINS_FROM_ANOTHER_MAC: "1",
    },
  });
  let air: Awaited<ReturnType<typeof launchApp>> | null = null;
  let workRun: HelperRun | null = null;
  const workTailscale = createClientTailscaleDialer({
    userDataDir: workUserData,
    binaryPath: workStandIn,
    computerName: () => "Linux Box",
    preferExistingProxy: true,
  });

  try {
    // 1. Pair and start headless work computer ("Linux Box").
    const workLink = (
      await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }))
    ).link;
    const workJoined = await joinHome({
      text: workLink,
      dataDir: workDataDir,
      io: { say: () => {}, ask: async () => "yes" },
      device: {
        name: "Linux Box",
        user: { name: userInfo().username, uid: userInfo().uid },
      },
      timeoutMs: 5_000,
    });
    if (!workJoined.ok) throw new Error(workJoined.reason);
    const workId = workJoined.grant.deviceId;
    const startedWork = startHelper({
      dataDir: workDataDir,
      say: () => {},
      retryMs: [50],
      log: () => {},
      tailscale: workTailscale,
    });
    if (!startedWork.ok) throw new Error(startedWork.reason);
    workRun = startedWork.run;

    // 2. Pair and launch controlling computer ("MacBook Air").
    const airLink = (
      await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }))
    ).link;
    const airGrant = await claimLink(airLink, {
      kind: "mac",
      name: "MacBook Air",
      window: true,
      user: { name: userInfo().username, uid: userInfo().uid },
    });
    const airId = airGrant.deviceId;
    new JoinedHome(join(airData, "joined")).join(airGrant, Date.now(), "MacBook Pro");
    air = await launchApp({
      userDataDir: airData,
      env: { INFINITARY_TAILSCALE_BIN: airStandIn },
    });

    // 3. From Home ("MacBook Pro") Settings -> Devices, control Linux Box (work computer).
    await openDevices(pro.page);
    await selectDevice(pro.page, workId);
    const proWorkRow = pro.page.locator(`[data-device-tailscale="${workId}"]`);
    await expect(proWorkRow).toBeVisible();
    const proWorkToggle = proWorkRow.getByRole("switch", {
      name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "Linux Box" }),
    });
    await expect(proWorkToggle).toHaveAttribute("aria-checked", "false");
    await pressKey(proWorkToggle, "Space");
    await expect(proWorkRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(workTrigger, "ok", "utf8");
    await expect(proWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(proWorkRow).toContainText("infinitary-linux-box.tail1234.ts.net");
    await proWorkRow.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(proWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );
    await expect(proWorkRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    await pressKey(proWorkToggle, "Space");
    await expect(proWorkToggle).toHaveAttribute("aria-checked", "false");
    rmSync(workTrigger, { force: true });

    // 4. From Home ("MacBook Pro") Settings -> Devices, control MacBook Air (connected controlling computer).
    await selectDevice(pro.page, airId);
    const proAirRow = pro.page.locator(`[data-device-tailscale="${airId}"]`);
    await expect(proAirRow).toBeVisible();
    const proAirToggle = proAirRow.getByRole("switch", {
      name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "MacBook Air" }),
    });
    await expect(proAirToggle).toHaveAttribute("aria-checked", "false");
    await pressKey(proAirToggle, "Space");
    await expect(proAirRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(airTrigger, "ok", "utf8");
    await expect(proAirRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(proAirRow).toContainText("infinitary-macbook-air.tail1234.ts.net");
    await proAirRow.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(proAirRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );

    // 5. From Controlling app ("MacBook Air") Settings -> Devices:
    //    - Its own row omits the duplicate peer Tailscale row (ControllingTab already shows it).
    //    - Linux Box's row turns built-in Tailscale on, signs in, and signs out.
    await openDevices(air.page);
    await selectDevice(air.page, airId);
    await expect(air.page.locator(`[data-device-tailscale="${airId}"]`)).toHaveCount(0);

    await selectDevice(air.page, workId);
    const airWorkRow = air.page.locator(`[data-device-tailscale="${workId}"]`);
    await expect(airWorkRow).toBeVisible();
    const airWorkToggle = airWorkRow.getByRole("switch", {
      name: m.settingsDevicesTailscaleSwitchOnPlace({ place: "Linux Box" }),
    });
    await expect(airWorkToggle).toHaveAttribute("aria-checked", "false");
    await pressKey(airWorkToggle, "Space");
    await expect(airWorkRow.locator("[data-tailscale-sign-in]")).toBeVisible();
    writeFileSync(workTrigger, "ok", "utf8");
    await expect(airWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "yes",
    );
    await expect(airWorkRow).toContainText("infinitary-linux-box.tail1234.ts.net");
    await airWorkRow.getByRole("button", { name: m.settingsDevicesTailscaleSignOut() }).click();
    await expect(airWorkRow.locator('[data-device-way="tailscale"]')).toHaveAttribute(
      "data-on",
      "no",
    );
  } finally {
    await workRun?.stop().catch(() => {});
    await workTailscale.close().catch(() => {});
    await air?.close();
    await pro.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
