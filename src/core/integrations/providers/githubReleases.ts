import { compareSemver } from "@shared/semver";
import { ForgeMovedError } from "../../forge";
import type { IntegrationEventItem, IntegrationEventSpec, IntegrationLook } from "../binding";
import {
  cursorOf,
  type GithubLookRead,
  get,
  instant,
  type MovedRepositories,
  movedTo,
  REPOSITORY,
  sinceOf,
} from "./githubRuns";

/**
 * GitHub's release event (docs/integrations.md, "GitHub's events"): a
 * release published in one repository, such as another project's that work
 * here builds on, read on the app's tick through the captain's GitHub
 * sign-in. Each item is one release by its id, with its typed facts in its
 * summary.
 */

export const RELEASE_PUBLISHED = "release_published";

export const GITHUB_RELEASE_EVENTS: readonly IntegrationEventSpec[] = [
  {
    name: RELEASE_PUBLISHED,
    // i18n-exempt: the agents' name for the event; Settings shows the catalog's words
    label: "A release is published",
    description:
      "A release is published in the repository: told once per release, drafts left out. With at_least, a version such as 1.4.0 (a leading v on either side is ignored), only a release at that version or newer is told, and one already published when the rule starts is told on its next look; without it, the first look finds its place at now. The summary carries the release's tag, name, whether it is a prerelease, when it was published and its page.",
    every: 5,
    // i18n-exempt: the agents' names for the fields; Settings shows the catalog's words
    filters: [
      { name: "repository", label: "Repository (owner/name)", required: true },
      { name: "at_least", label: "Lowest version (empty for any new release)" },
    ],
    checkFilter: (filter) => {
      const repository = filter?.repository?.trim() ?? "";
      if (!REPOSITORY.test(repository))
        // i18n-exempt: a refusal served to the agent saving the rule, which reads English
        return "Name the repository as owner/name to listen to its releases.";
      const atLeast = filter?.at_least?.trim();
      if (atLeast && version(atLeast) === undefined)
        // i18n-exempt: a refusal served to the agent saving the rule, which reads English
        return `at_least takes a version such as 1.4.0; "${atLeast}" is not one.`;
      return undefined;
    },
  },
];

type Release = {
  id: number;
  tag_name: string;
  name?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  html_url?: string;
};

/** A tag as a version: its leading v dropped, or undefined when it names none. */
function version(tag: string): string | undefined {
  const bare = tag.trim().replace(/^v/i, "");
  return compareSemver(bare, bare) === null ? undefined : bare;
}

/**
 * Look for releases published since the cursor, on GitHub's newest page. A
 * rule without at_least finds its place at now; one with it finds its place
 * before every release, so a release already out is told on the next look.
 * The cursor moves to the newest release listed, so none is told twice.
 */
export async function lookForReleases(
  read: GithubLookRead,
  cursor: string | null,
  filter: Record<string, string> | undefined,
  now: number,
  moved: MovedRepositories = new Map(),
): Promise<IntegrationLook> {
  const named = filter?.repository?.trim() ?? "";
  if (!REPOSITORY.test(named))
    throw new Error("Name the repository as owner/name to listen to its releases.");
  const atLeast = filter?.at_least?.trim() ? version(filter.at_least) : undefined;
  const since = cursor === null ? undefined : sinceOf(cursor);
  // A first look only finds its place, since the scheduler fires nothing it
  // reads (docs/automation.md, "Events"). With at_least that place is before
  // every release, so the next look tells one already out.
  if (since === undefined)
    return {
      cursor: cursorOf(atLeast === undefined ? instant(now) : instant(0)),
      items: [],
      ...(cursor === null ? {} : { resynced: true }),
    };
  const list = async (repository: string) =>
    ((await get(read, `/repos/${repository}/releases?per_page=30`)).body as Release[]) ?? [];
  let repository = moved.get(named.toLowerCase()) ?? named;
  let releases: Release[];
  try {
    releases = await list(repository);
  } catch (error) {
    const current = error instanceof ForgeMovedError ? await movedTo(read, error.path) : undefined;
    if (!current || current.toLowerCase() === repository.toLowerCase()) throw error;
    moved.set(named.toLowerCase(), current);
    repository = current;
    releases = await list(repository);
  }
  const published = releases
    .filter((release) => !release.draft && release.published_at)
    .sort((a, b) => Date.parse(a.published_at ?? "") - Date.parse(b.published_at ?? ""));
  const items: IntegrationEventItem[] = [];
  for (const release of published) {
    const at = release.published_at ?? "";
    if (Date.parse(at) <= Date.parse(since)) continue;
    if (atLeast !== undefined) {
      const tagged = version(release.tag_name);
      if (tagged === undefined || (compareSemver(tagged, atLeast) ?? -1) < 0) continue;
    }
    items.push(told(repository, release));
  }
  const newest = published.at(-1)?.published_at;
  const next = newest && Date.parse(newest) > Date.parse(since) ? newest : since;
  return { cursor: cursorOf(next), items };
}

function told(repository: string, release: Release): IntegrationEventItem {
  const name =
    release.name?.trim() && release.name.trim() !== release.tag_name
      ? ` "${release.name.trim()}"`
      : "";
  return {
    id: String(release.id),
    // i18n-exempt: the event's summary, read by the first mate in English
    summary: `Release ${release.tag_name}${name} of ${repository}${release.prerelease ? ", a prerelease," : ""} published at ${release.published_at}.${release.html_url ? ` ${release.html_url}` : ""}`,
  };
}
