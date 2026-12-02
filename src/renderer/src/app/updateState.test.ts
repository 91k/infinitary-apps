import type { UpdateInstallOptions, UpdateStatus } from "@shared/update";
import { UPDATE_STEP_WORDS } from "@shared/updateWords";
import { afterEach, expect, it, vi } from "vitest";
import { installOfferedUpdate, useUpdateState } from "./updateState";

afterEach(() => {
  vi.unstubAllGlobals();
});

const LET_GO: UpdateStatus = {
  currentVersion: "0.1.30",
  channel: "stable",
  latestVersion: "0.1.31",
  updateAvailable: true,
  releaseUrl: null,
  upgradeCommand: "",
  install: { asksPassword: false, restarts: true },
  letGo: { tasks: ["Release notes"] },
};

// Review INF-8024 (`src/shared/contract-changes/update-save-limit.md`): a home
// without the change refuses Update now's `{ now: true }`. The panel says the
// install did not start, and never asks it again as an ordinary install, which
// would wait for the work the person chose to cut.
it("says a refused Update now did not start, and never asks it again without now", async () => {
  const asked: (UpdateInstallOptions | undefined)[] = [];
  vi.stubGlobal("window", {
    infinitary: {
      update: {
        install: async (options?: UpdateInstallOptions) => {
          asked.push(options);
          throw new Error("Rejected inf:update:install: malformed request");
        },
        status: async () => LET_GO,
      },
    },
  });
  useUpdateState.setState({ status: LET_GO });
  await installOfferedUpdate({ now: true });
  expect(asked).toEqual([{ now: true }]);
  expect(useUpdateState.getState().problem).toBe(UPDATE_STEP_WORDS.unconfirmed);
  expect(useUpdateState.getState().busy).toBe(false);
});
