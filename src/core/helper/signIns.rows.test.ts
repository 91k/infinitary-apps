import type { AccountView } from "@shared/accounts";
import { describe, expect, it } from "vitest";
import { rowsForHome } from "./signIns";

/**
 * A computer that runs work tells its home each Claude account's login and
 * plan side only when the home lists the contract change that reads it
 * (`claude-login-on-account-rows`, `claude-plan-side-on-rows`), so an older
 * home's stricter reader never meets a field it does not know.
 */

const SEAT: AccountView = {
  id: "seat",
  providerId: "anthropic-claude",
  kind: "subscription_oauth",
  label: "dev@example.com",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: 1,
  claudeLogin: "terminal",
  planSide: "work",
};

describe("rowsForHome", () => {
  it("keeps the plan side and login for a home that lists both changes", () => {
    const [row] = rowsForHome([SEAT], ["claude-login-on-account-rows", "claude-plan-side-on-rows"]);
    expect(row).toEqual(SEAT);
  });

  it("drops the plan side for a home that lists only the login change", () => {
    const [row] = rowsForHome([SEAT], ["claude-login-on-account-rows"]);
    expect(row?.planSide).toBeUndefined();
    expect(row?.claudeLogin).toBe("terminal");
  });

  it("drops both for a home that lists no changes", () => {
    const [row] = rowsForHome([SEAT], null);
    expect(row).not.toHaveProperty("planSide");
    expect(row).not.toHaveProperty("claudeLogin");
    expect(row?.label).toBe("dev@example.com");
  });
});
