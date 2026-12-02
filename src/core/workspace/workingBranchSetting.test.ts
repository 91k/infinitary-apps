import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { RepoRegistry } from "./repoRegistry";

// The working branch is a project setting: a name is saved, an empty value
// clears it, and a space or a leading dash is refused with the record unchanged.
describe("working branch setting", () => {
  let db: ReturnType<typeof openInMemoryDatabase>;
  afterEach(() => {
    db?.close();
    vi.unstubAllEnvs();
  });

  it("saves staging, clears it, and refuses a name with a space", async () => {
    vi.stubEnv("HOME", scratchDir("working-branch-home-"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    db = openInMemoryDatabase();
    const registry = new RepoRegistry(db, scratchDir("working-branch-fleet-"));
    const { repo } = await registry.setup({ kind: "init", name: "meter" });
    expect(repo.workingBranch).toBeUndefined();
    registry.configure(repo.id, { workingBranch: "staging" });
    expect(registry.get(repo.id)?.workingBranch).toBe("staging");
    registry.configure(repo.id, { workingBranch: null });
    expect(registry.get(repo.id)?.workingBranch).toBeUndefined();
    registry.configure(repo.id, { workingBranch: "staging" });
    expect(() => registry.configure(repo.id, { workingBranch: "has space" })).toThrow(
      /branch name/i,
    );
    expect(() => registry.configure(repo.id, { workingBranch: "-bad" })).toThrow(/branch name/i);
    expect(registry.get(repo.id)?.workingBranch).toBe("staging");
  });
});
