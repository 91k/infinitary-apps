import { describe, expect, it } from "vitest";
import { branchWorkGoesInto, isWorkingBranchName } from "./workingBranch";

// The captain's working-branch setting: empty keeps the host default, and a
// name with a space or a leading dash is not a branch name.
describe("branchWorkGoesInto", () => {
  it("uses the host default when the setting is empty", () => {
    expect(branchWorkGoesInto(undefined, "main")).toBe("main");
    expect(branchWorkGoesInto(null, "main")).toBe("main");
    expect(branchWorkGoesInto("  ", "main")).toBe("main");
  });

  it("uses the saved name when one is set", () => {
    expect(branchWorkGoesInto("staging", "main")).toBe("staging");
  });
});

describe("isWorkingBranchName", () => {
  it("accepts a plain branch name and refuses a space or a leading dash", () => {
    expect(isWorkingBranchName("staging")).toBe(true);
    expect(isWorkingBranchName("release/1.2")).toBe(true);
    expect(isWorkingBranchName("has space")).toBe(false);
    expect(isWorkingBranchName("-bad")).toBe(false);
    expect(isWorkingBranchName("foo..bar")).toBe(false);
  });
});
