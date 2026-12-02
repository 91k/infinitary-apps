import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import { seedRepo } from "./githubStub";
import { launchApp } from "./launch";

import { seedHostedOrigins, seedProject } from "./projectSeed";
import { projectLine, projectSettings } from "./projects";
import { readSavedData } from "./savedData";
import { pressKey } from "./windowKeys";

/**
 * The captain's working-branch setting: Settings → Projects shows Working
 * branch, Enter saves a name, and a name with a space is refused with the
 * record unchanged. The completion signal is the saved `working_branch`.
 * Requires desktop Electron and local git; no sign-in or shared project.
 */
test("a project's working branch is saved by keys and a space is refused", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-working-branch-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const launched = await launchApp({ withMockProvider: true, userDataDir });
  try {
    const { page, app } = launched;
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1100, 900);
    });
    const saved = () =>
      readSavedData(
        userDataDir,
        (savedDb) =>
          (
            savedDb
              .prepare("SELECT working_branch FROM repos WHERE id = ?")
              .get("repo-meterlab") as {
              working_branch: string | null;
            }
          ).working_branch,
      );

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Projects", exact: true }).click();
    await pressKey(projectLine(page, "repo-meterlab").getByRole("button"), "Enter");
    const row = projectSettings(page, "repo-meterlab");
    const field = row.getByRole("textbox", { name: "Working branch" });
    await expect(field).toBeVisible();
    await expect(field).toHaveValue("");
    expect(await saved()).toBeNull();

    const changesLabel = row.locator("[data-project-group-label]").filter({ hasText: "Changes" });
    await changesLabel.scrollIntoViewIfNeeded();
    const evidence = process.env.WORKING_BRANCH_EVIDENCE;
    if (evidence) {
      const clip = await row.evaluate((panel) => {
        const text = (node: Element) => (node.textContent ?? "").trim();
        const groups = [...panel.querySelectorAll("[data-project-group-label]")];
        const changes = groups.find((node) => text(node) === "CHANGES" || text(node) === "Changes");
        const tasks = groups.find((node) => text(node) === "TASKS" || text(node) === "Tasks");
        if (!changes || !tasks) throw new Error("the Changes group is not on the project page");
        const top = changes.getBoundingClientRect();
        const bottom = tasks.getBoundingClientRect();
        return { x: top.x, y: top.y, width: top.width, height: bottom.y - top.y };
      });
      await page.screenshot({ path: `${evidence}/project-settings-after.png`, clip });
    }
    const save = row.getByRole("button", { name: "Save" }).first();
    const clipOf = () =>
      row.evaluate((panel) => {
        const text = (node: Element) => (node.textContent ?? "").trim();
        const groups = [...panel.querySelectorAll("[data-project-group-label]")];
        const changes = groups.find((node) => text(node) === "CHANGES" || text(node) === "Changes");
        const tasks = groups.find((node) => text(node) === "TASKS" || text(node) === "Tasks");
        if (!changes || !tasks) throw new Error("the Changes group is not on the project page");
        const top = changes.getBoundingClientRect();
        const bottom = tasks.getBoundingClientRect();
        return { x: top.x, y: top.y, width: top.width, height: bottom.y - top.y };
      });
    const savedTheme = await page.evaluate(() => window.infinitary.settings.getPreferences());
    for (const theme of ["dark", "light"] as const) {
      const shown = { ...savedTheme, appearance: { ...savedTheme.appearance, theme } };
      const windowId = await (await app.browserWindow(page)).evaluate((window) => window.id);
      await app.evaluate(
        ({ BrowserWindow, nativeTheme }, { shown, windowId }) => {
          const appWindow = BrowserWindow.fromId(windowId);
          if (!appWindow) throw new Error("No window to show the theme in");
          nativeTheme.themeSource = shown.appearance.theme;
          appWindow.webContents.send("inf:shell:preferences", shown);
        },
        { shown, windowId },
      );
      await expect.poll(() => page.evaluate(() => document.body.dataset.theme)).toBe(theme);
      await changesLabel.evaluate((node) => node.scrollIntoView({ block: "start" }));
      await page.screenshot({
        path: `release-notes/pictures/working-branch-${theme}.png`,
        clip: await clipOf(),
      });
    }
    await field.fill("staging");
    await expect(save).toBeEnabled();
    await pressKey(field, "Enter");
    await expect.poll(saved).toBe("staging");
    await expect(save).toBeDisabled();

    await field.fill("has space");
    await expect(field).toHaveValue("has space");
    await expect(save).toBeEnabled();
    await pressKey(field, "Enter");
    await expect(row.getByRole("alert")).toContainText("branch name");
    await expect.poll(saved).toBe("staging");
  } finally {
    await launched.close();
  }
});
