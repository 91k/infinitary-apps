import { z } from "zod";

/**
 * A git branch name this setting may store: one path, no spaces, no
 * revision markers, and no leading dash. Empty is not a name; the patch
 * sends null to clear the setting.
 */
export function isWorkingBranchName(name: string): boolean {
  if (name.length < 1 || name.length > 250) return false;
  if (name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith("."))
    return false;
  if (name.includes("..") || name.includes("@{") || name.includes("//") || name.includes("\\"))
    return false;
  return /^[\p{L}\p{N}._/-]+$/u.test(name);
}

export const workingBranchSchema = z.string().trim().min(1).max(250).refine(isWorkingBranchName, {
  // i18n-exempt: a tool answer, not shown in the window
  message: "Not a branch name.",
});

/**
 * The branch work goes into: the project's working branch when one is set,
 * otherwise the host's default branch. An empty setting is unset.
 */
export function branchWorkGoesInto(
  workingBranch: string | null | undefined,
  hostDefault: string,
): string {
  const name = workingBranch?.trim();
  return name ? name : hostDefault;
}

/**
 * The branch work goes into, reading the host default only when the setting
 * is empty. A failed host read must not stop a project that already named one.
 */
export async function resolvedWorkBranch(
  workingBranch: string | null | undefined,
  hostDefault: () => Promise<string>,
): Promise<string> {
  const name = workingBranch?.trim();
  if (name) return name;
  return hostDefault();
}
