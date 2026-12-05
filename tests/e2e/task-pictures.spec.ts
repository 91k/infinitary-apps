import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { appPathsFor, crewmateTempDir } from "../../src/core/paths";
import { HANDOVER_IN_DIR_NAME } from "../../src/core/tasks/handoverFiles";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { encodePng } from "./pictureFixtures";
import { dropFiles, PASTE_PICTURE_PNG_BASE64, pastePictures, promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import {
  expandDock,
  expectRecordBar,
  expectRecordBody,
  openGroup,
  pressRow,
  recordBarButton,
  recordCard,
  rowAtRest,
  taskKey,
} from "./rails";
import { FILE_TASK_PROMPT_MARKER, fileTask } from "./scenarios/fileTask";

/**
 * The captain's pictures stay with the task the captain's message became
 * (`docs/task-capture.md`, "Pictures stay with the task"). A message whose
 * pictures were pasted or dropped into the main input becomes a task, and
 * the crewmate that takes the task is served those pictures with its brief,
 * which names copies in that task's hand-over folder - even when the task
 * starts only after the app was quit and opened again (INF-1446).
 */

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** A second picture, unlike the pasted one, given to the input as a file on disk. */
const DROPPED_PNG = encodePng(12, 12, () => [200, 80, 40]);

const shell = (page: Page) => page.locator("[data-voice-input-shell]");

/** The crewmate's first request for the task titled `title`, once the provider has it. */
async function servedBrief(app: LaunchedApp, title: string): Promise<string> {
  const find = () =>
    (app.mockProvider?.requestBodies() ?? []).find(
      (body) =>
        body.includes("You are a crewmate") &&
        body.includes(`Goal: Complete`) &&
        body.includes(title),
    );
  await expect.poll(() => find() ?? null, { timeout: 30_000 }).not.toBeNull();
  return find() as string;
}

/** The brief's words as the crewmate reads them: its first user message. */
function briefWords(body: string): string {
  return providerMessages(body).find((message) => message.role === "user")?.text ?? "";
}

/** The app's own copies the brief names, by path. */
function namedCopies(words: string): string[] {
  return [...words.matchAll(/^- [^\n]+?: (\/[^\n]+\.png)$/gm)].map((match) => match[1] ?? "");
}

/** The receiving task's folder, independently of the paths its brief names. */
async function taskHandoverDir(app: LaunchedApp, title: string): Promise<string> {
  const taskId = await app.page.evaluate(
    async (wanted) =>
      (await window.infinitary.tasks.board()).tasks.find((task) => task.title === wanted)?.id,
    title,
  );
  expect(taskId).toBeDefined();
  return join(
    crewmateTempDir(appPathsFor(app.userDataDir), taskId as string),
    HANDOVER_IN_DIR_NAME,
  );
}

async function send(page: Page, words: string): Promise<void> {
  const input = promptInput(page);
  await input.fill(words);
  await input.press("Enter");
  await expect(input).toHaveValue("");
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("pictures pasted and dropped into a message reach the crewmate the message starts", async ({}, testInfo) => {
  launched = await launchApp({ scenarios: [fileTask], withMockProvider: true });
  const { page } = launched;
  await expect(promptInput(page)).toBeEnabled({ timeout: 30_000 });
  const title = "fix the layout shown in these pictures";

  await pastePictures(promptInput(page), [{ name: "pasted.png" }]);
  const dropped = join(scratchDir("infinitary-task-pictures-files-"), "dropped.png");
  writeFileSync(dropped, DROPPED_PNG);
  await dropFiles(page, shell(page), [dropped]);
  await expect(shell(page).locator("[data-voice-input-attachment]")).toHaveCount(2);
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);

  const body = await servedBrief(launched, title);
  writeFileSync(testInfo.outputPath("spawned-brief.json"), body);
  expect(body).toContain(PASTE_PICTURE_PNG_BASE64);
  expect(body).toContain(DROPPED_PNG.toString("base64"));
  const copies = namedCopies(briefWords(body));
  expect(copies).toHaveLength(2);
  const handoverDir = await taskHandoverDir(launched, title);
  for (const copy of copies) expect(dirname(copy)).toBe(handoverDir);
  const bytes = copies.map((copy) => readFileSync(copy).toString("base64")).sort();
  expect(bytes).toEqual([PASTE_PICTURE_PNG_BASE64, DROPPED_PNG.toString("base64")].sort());
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a picture on a message that files a task reaches its crewmate after a relaunch", async ({}, testInfo) => {
  launched = await launchApp({ scenarios: [fileTask], withMockProvider: true });
  const { userDataDir, homeDir } = launched;
  const title = "redesign the panel in this screenshot";
  await expect(promptInput(launched.page)).toBeEnabled({ timeout: 30_000 });
  await pastePictures(promptInput(launched.page), [{ name: "screenshot.png" }]);
  await send(launched.page, `${FILE_TASK_PROMPT_MARKER} ${title}`);
  const key = await taskKey(launched.page, title);

  await launched.close();
  launched = await launchApp({
    scenarios: [fileTask],
    withMockProvider: true,
    userDataDir,
    homeDir,
  });
  const { page } = launched;
  await expandDock(page, "now");
  await openGroup(page, "backlog");
  await rowAtRest(page, key);
  await pressRow(page, key);
  await expect(recordCard(page)).toBeVisible();
  await expectRecordBody(page);
  expect(await expectRecordBar(page)).toMatchObject({ next: "start" });
  await recordBarButton(page, "next").click();

  const body = await servedBrief(launched, title);
  writeFileSync(testInfo.outputPath("relaunched-brief.json"), body);
  expect(body).toContain(PASTE_PICTURE_PNG_BASE64);
  const copies = namedCopies(briefWords(body));
  expect(copies).toHaveLength(1);
  const [copy] = copies;
  expect(dirname(copy ?? "")).toBe(await taskHandoverDir(launched, title));
  expect(readFileSync(copy ?? "").toString("base64")).toBe(PASTE_PICTURE_PNG_BASE64);
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured fixture signature.
test("a message of nine pictures rides four to the first mate and hands its crewmate all nine", async ({}, testInfo) => {
  // A whole set in one message (docs/composer.md, "Paste and limits"; INF-7874's plan, part 1).
  launched = await launchApp({ scenarios: [fileTask], withMockProvider: true });
  const { page } = launched;
  await expect(promptInput(page)).toBeEnabled({ timeout: 30_000 });
  const title = "match the spacing across all of these screens";
  const folder = scratchDir("infinitary-task-pictures-set-");
  const nine = Array.from({ length: 9 }, (_, i) => {
    const png = encodePng(12, 12, () => [20 * i, 120, 255 - 20 * i]);
    const path = join(folder, `screen-${i + 1}.png`);
    writeFileSync(path, png);
    return { path, base64: png.toString("base64") };
  });
  await dropFiles(
    page,
    shell(page),
    nine.map((picture) => picture.path),
  );
  await expect(shell(page).locator("[data-voice-input-attachment]")).toHaveCount(9);
  await send(page, `${SPAWN_PROMPT_MARKER} ${title}`);

  const body = await servedBrief(launched, title);
  writeFileSync(testInfo.outputPath("set-brief.json"), body);
  // The brief rides the first four and names a copy of every one in the task's folder.
  for (const picture of nine.slice(0, 4)) expect(body).toContain(picture.base64);
  for (const picture of nine.slice(4)) expect(body).not.toContain(picture.base64);
  const copies = namedCopies(briefWords(body));
  expect(copies).toHaveLength(9);
  const handoverDir = await taskHandoverDir(launched, title);
  for (const copy of copies) expect(dirname(copy)).toBe(handoverDir);
  expect(copies.map((copy) => readFileSync(copy).toString("base64")).sort()).toEqual(
    nine.map((picture) => picture.base64).sort(),
  );

  // The first mate's own request rode the first four and one line on the other five.
  const firstmate = (launched.mockProvider?.requestBodies() ?? []).find(
    (each) => !each.includes("You are a crewmate") && each.includes(title),
  );
  writeFileSync(testInfo.outputPath("set-firstmate.json"), firstmate ?? "");
  for (const picture of nine.slice(0, 4)) expect(firstmate).toContain(picture.base64);
  for (const picture of nine.slice(4)) expect(firstmate).not.toContain(picture.base64);
  expect(firstmate).toContain("5 more pictures came with this message than reached you.");
});
