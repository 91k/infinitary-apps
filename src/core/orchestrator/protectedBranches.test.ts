import { describe, expect, it } from "vitest";
import type { ApiRoute } from "../forge/api";
import { guardApiWrite, MERGE_WRITE_REFUSAL } from "../forge/apiWriteGuard";
import { routeWorkingBranches } from "./protectedBranches";

const route = (rest: string): ApiRoute => ({
  method: "DELETE",
  write: true,
  path: `/repos/examples/meter/${rest}`,
  rest,
  rerun: false,
  own: true,
});

// A seat or panel write names a repository in its route, not a task, so the
// working branch it must protect is the registered project's, not the task's.
describe("routeWorkingBranches", () => {
  it("protects the working branch of the project the route names, and not another project's", async () => {
    const protect = routeWorkingBranches(
      {
        list: () => [
          { origin: "https://github.com/examples/meter.git", workingBranch: "staging" },
          { origin: "https://github.com/examples/other.git", workingBranch: "release" },
        ],
      },
      "/repos/examples/meter/git/refs/heads/staging",
    );
    await expect(
      guardApiWrite(
        "github",
        route("git/refs/heads/staging"),
        undefined,
        () => Promise.resolve("main"),
        protect,
      ),
    ).rejects.toMatchObject({ failure: "refused", message: MERGE_WRITE_REFUSAL });
    await expect(
      guardApiWrite(
        "github",
        route("git/refs/heads/release"),
        undefined,
        () => Promise.resolve("main"),
        protect,
      ),
    ).resolves.toBeUndefined();
  });
});
