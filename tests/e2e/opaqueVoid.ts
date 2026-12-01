import { expect, type Page } from "@playwright/test";

/**
 * Checks that a window not marked translucent paints the opaque void under
 * the 40% default wash: the wash tints only a shown Mac window's material, so
 * a hidden window and every other platform keep `--bg-0`
 * (docs/translucent-window.md, "What stays opaque").
 */
export async function expectOpaqueVoid(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--wash-strength").trim(),
      ),
    )
    .toBe("40%");
  const painted = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--bg-0)";
    document.body.appendChild(probe);
    const void0 = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      material: document.documentElement.dataset.windowMaterial ?? null,
      body: getComputedStyle(document.body).backgroundColor,
      void0,
    };
  });
  expect(painted.material).not.toBe("translucent");
  expect(painted.void0).toMatch(/^rgb\(/);
  expect(painted.body).toBe(painted.void0);
}
