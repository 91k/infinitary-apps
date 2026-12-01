import type { CustomApiView } from "@shared/customApi";
import type { CustomFileDefinition } from "@shared/customApiFile";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

// INF-7872, part 1 of its approved plan: a model whose check saw it reason with
// no reasoning level sent says Reasons on its own where its line is, in the
// Settings list and on the connection form, for as long as that check stands:
// a change to the line or to what the check was sent through drops it, and a
// rename does not.

/** A local Ollama connection whose qwen3:4b thought unasked during Save's check. */
const SAVED: CustomApiView = {
  accountId: "local-ollama",
  label: "Local Ollama",
  baseUrl: "http://127.0.0.1:11434/v1",
  mode: "local",
  protocol: "openai-completions",
  keyPresent: false,
  noKey: true,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [
    {
      id: "qwen3:4b",
      context: 32_768,
      output: 8192,
      checked: true,
      reasonsOnItsOwn: true,
      state: "checked",
    },
    {
      id: "plain-model",
      context: 32_768,
      output: 8192,
      checked: true,
      reasonsOnItsOwn: false,
      state: "checked",
    },
  ],
};

function line(within: Element, id: string): Element {
  const found = within.querySelector(`[data-custom-model-row="${id}"]`);
  if (!found) throw new Error(`No line for ${id}`);
  return found;
}

function mounted(): { mount: HTMLDivElement; root: ReturnType<typeof createRoot> } {
  const bridge = fakeBridge({ "inf:accounts:custom:profiles": [] });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  return { mount, root: createRoot(mount) };
}

function field(within: Element, value: string): HTMLInputElement {
  const found = [...within.querySelectorAll<HTMLInputElement>("input")].find(
    (input) => input.value === value,
  );
  if (!found) throw new Error(`No field holding ${value}`);
  return found;
}

test("the form's line says Reasons on its own while its check stands", async () => {
  const { mount, root } = mounted();
  root.render(<CustomApiForm original={SAVED} onClose={() => root.render(null)} />);
  try {
    await shown(".fm-custom-body");
    expect(line(mount, "qwen3:4b").textContent).toContain("Reasons on its own");
    expect(line(mount, "plain-model").textContent).not.toContain("Reasons on its own");

    // A new name is no part of the check.
    await userEvent.fill(field(mount, SAVED.label), "Ollama on this Mac");
    expect(line(mount, "qwen3:4b").textContent).toContain("Reasons on its own");

    // A new model ID leaves no check standing for that line.
    await userEvent.fill(field(mount, "qwen3:4b"), "qwen3:8b");
    await expect
      .poll(() => line(mount, "qwen3:8b").textContent)
      .not.toContain("Reasons on its own");
  } finally {
    root.unmount();
    mount.remove();
  }
});

test("a new address drops the tag the old server's check earned", async () => {
  const { mount, root } = mounted();
  root.render(<CustomApiForm original={SAVED} onClose={() => root.render(null)} />);
  try {
    await shown(".fm-custom-body");
    expect(line(mount, "qwen3:4b").textContent).toContain("Reasons on its own");
    await userEvent.fill(field(mount, SAVED.baseUrl), "http://127.0.0.1:11435/v1");
    await expect
      .poll(() => line(mount, "qwen3:4b").textContent)
      .not.toContain("Reasons on its own");
  } finally {
    root.unmount();
    mount.remove();
  }
});

const QWEN_LINE = { id: "qwen3:4b", context: 32_768, output: 8192 };
const PLAIN_LINE = { id: "plain-model", context: 32_768, output: 0 };

/** The same connection as a connection file defines it, leaving plain-model's output to each computer. */
const DEFINITION: CustomFileDefinition = {
  label: SAVED.label,
  baseUrl: SAVED.baseUrl,
  protocol: SAVED.protocol,
  headers: [],
  models: [QWEN_LINE, PLAIN_LINE],
};

for (const [state, stands] of [
  ["current", true],
  ["changed", false],
] as const)
  test(`a file-defined Edit shows a saved tag ${stands ? "while the file still says what was checked" : "no longer once the file changed"}`, async () => {
    const { mount, root } = mounted();
    root.render(
      <CustomApiForm
        original={{
          ...SAVED,
          file: { name: "local-ollama", state },
          models: SAVED.models.map((model) => ({ ...model, reasonsOnItsOwn: true })),
        }}
        fromFile={{ name: "local-ollama", definition: DEFINITION }}
        onClose={() => root.render(null)}
      />,
    );
    try {
      await shown(".fm-custom-body");
      // plain-model's output is the home's saved 8,192, not the file's blank.
      for (const id of ["qwen3:4b", "plain-model"]) {
        expect(line(mount, id).textContent?.includes("Reasons on its own")).toBe(stands);
        expect(line(mount, id).getAttribute("data-state")).toBe(stands ? "ok" : null);
      }
    } finally {
      root.unmount();
      mount.remove();
    }
  });

test("a file line whose profile the home refused shows no check of its own", async () => {
  const { mount, root } = mounted();
  root.render(
    <CustomApiForm
      original={{ ...SAVED, file: { name: "local-ollama", state: "current" } }}
      fromFile={{
        name: "local-ollama",
        definition: {
          ...DEFINITION,
          models: [{ ...QWEN_LINE, reasoningProfile: "unknown-profile" }, PLAIN_LINE],
        },
      }}
      onClose={() => root.render(null)}
    />,
  );
  try {
    await shown(".fm-custom-body");
    // The home still runs qwen3:4b with no profile; its check is not for this line.
    expect(line(mount, "qwen3:4b").textContent).not.toContain("Reasons on its own");
    expect(line(mount, "qwen3:4b").getAttribute("data-state")).toBeNull();
    expect(line(mount, "plain-model").getAttribute("data-state")).toBe("ok");
  } finally {
    root.unmount();
    mount.remove();
  }
});

test("a new key on a file-defined connection drops every line's check, tag and status alike", async () => {
  const { mount, root } = mounted();
  root.render(
    <CustomApiForm
      original={{ ...SAVED, file: { name: "local-ollama", state: "current" } }}
      fromFile={{ name: "local-ollama", definition: DEFINITION }}
      onClose={() => root.render(null)}
    />,
  );
  try {
    await shown(".fm-custom-body");
    expect(line(mount, "plain-model").getAttribute("data-state")).toBe("ok");
    await userEvent.fill(
      mount.querySelector<HTMLInputElement>('input[type="password"]') as HTMLInputElement,
      "sk-local",
    );
    await expect.poll(() => line(mount, "plain-model").getAttribute("data-state")).toBeNull();
    expect(line(mount, "qwen3:4b").getAttribute("data-state")).toBeNull();
    expect(line(mount, "qwen3:4b").textContent).not.toContain("Reasons on its own");
  } finally {
    root.unmount();
    mount.remove();
  }
});
