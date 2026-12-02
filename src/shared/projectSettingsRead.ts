import type { RepoView } from "./repos";

/** The project list a settings read shows, including the working branch. */
export function projectSettingsRead(projects: RepoView[]): Record<string, unknown>[] {
  return projects.map(
    ({
      id,
      name,
      scope,
      path,
      origin,
      host,
      kind,
      delivery,
      autonomy,
      rigor,
      costLimit,
      placementRequirements,
      noChecks,
      batchGap,
      contributorDisclosure,
      workingBranch,
    }) => ({
      id,
      name,
      scope,
      path,
      origin,
      host,
      kind,
      delivery,
      autonomy,
      rigor,
      costLimit,
      placementRequirements,
      requireChecks: !noChecks,
      batchGap: batchGap ?? null,
      contributorDisclosure: contributorDisclosure ?? null,
      workingBranch: workingBranch ?? null,
    }),
  );
}
