import { fileSizeWords } from "@shared/attachments";
import { cardLogUrl, parseCardLogFileName } from "@shared/cardPictures";
import type { CardSectionRecord, SavedCardSection } from "@shared/cardSections";
import type { ChangePresentation } from "@shared/changePresentation";
import { type LiveValidationSummary, liveValidationLine } from "@shared/liveValidationSummary";
import { runbookManifestSchema } from "@shared/runbooks";
import { storyPartRefusal } from "../pi/changePresentation";
import {
  type CardSectionDefinition,
  fillRecordSection,
  readKeptCardSections,
  sectionDataRefusal,
} from "../runbooks/cardSections";
import appCardSections from "./appCardSections.generated.json" with { type: "json" };

/**
 * The section a runbook that is on declares for a host record, when one
 * replaces the app's default (docs/forge.md, "A section").
 */
export type RecordSectionLookup = (id: CardSectionRecord) => CardSectionDefinition | undefined;

let defaults: ReadonlyMap<string, CardSectionDefinition> | undefined;

/** The app's own section for a host record, read once from its kept copy of `resources/card-sections`. */
export function appCardSection(id: CardSectionRecord): CardSectionDefinition {
  defaults ??= new Map(
    readKeptCardSections(
      appCardSections.files,
      runbookManifestSchema.pick({ cardSections: true }).parse(appCardSections.manifest),
    ).map((definition) => [definition.declaration.id, definition]),
  );
  const found = defaults.get(id);
  if (!found) throw new Error(`The app has no default section for the ${id} record.`);
  return found;
}

type Row = LiveValidationSummary["rows"][number];
type Evidence = Row["evidence"][number];

/**
 * A kept file as the section draws it. Files stay private to the app: a
 * picture or recording opens in the picture viewer from a fold, and a kept
 * text transcript is one line, its name and size, that opens it in the log
 * reader over the card; its text never reaches the data (INF-3887: 37
 * pasted logs made a merge card 1,383,135 characters long, past what the
 * window opens).
 */
function evidenceData(item: Evidence): Record<string, unknown> {
  const view = Boolean(item.picture || item.media);
  return {
    kind: view ? "view" : "file",
    description: item.description,
    size: fileSizeWords(item.bytes),
    // Digits the card writes bare (the log reader's size, a recording's
    // length) travel as text, since the fill groups every number it draws.
    ...(!view && parseCardLogFileName(item.file)
      ? { log: { url: cardLogUrl(item.file), bytes: String(item.bytes) } }
      : {}),
    ...(item.picture ? { picture: item.picture } : {}),
    ...(item.media && item.picture
      ? {
          demo: {
            url: item.media,
            ...(item.durationMs ? { duration: String(item.durationMs) } : {}),
          },
        }
      : {}),
  };
}

/**
 * The Live validation section's data, from the host's validation record
 * as the story keeps it (`resources/card-sections/live-validation/schema.json`).
 * The pull request's data carries no kept files and no approvals, which
 * are never published, so no template can publish them.
 */
export function liveValidationData(summary: LiveValidationSummary): {
  card: Record<string, unknown>;
  markdown: Record<string, unknown>;
} {
  const card = {
    line: liveValidationLine(summary),
    label: summary.label,
    reason: summary.reason,
    revision: summary.revision,
    ...(summary.head === undefined ? {} : { head: summary.head }),
    ...(summary.live === undefined ? {} : { live: summary.live }),
    ...(summary.total === undefined ? {} : { total: summary.total }),
    ...(summary.verdict === undefined ? {} : { verdict: summary.verdict }),
    rows: summary.rows.map((row) => ({
      id: row.id,
      action: row.action,
      supplementary: Boolean(row.supplementary),
      result: row.result,
      reason: row.reason,
      evidence: row.evidence.map(evidenceData),
    })),
    approvals: (summary.approvals ?? []).map(({ scenario, source, runs }) => ({
      scenario,
      source,
      runs: String(runs),
    })),
  };
  return {
    card,
    markdown: { ...card, rows: card.rows.map((row) => ({ ...row, evidence: [] })), approvals: [] },
  };
}

/** The log reader's own buttons, which a record section may draw (`evidence.card.html`). */
const LOG_BUTTON = /<button type="button" data-inf-log="[^"<>]*"(?: data-inf-log-bytes="\d+")?>/g;

/**
 * What a runbook's replacement draws that a merge card cannot hold, by the
 * rule for any HTML inside the merge card (`storyPartRefusal`), apart from
 * the log reader's own buttons, which the record's kept transcripts need;
 * undefined when it holds.
 */
function replacementRefusal(card: string, title: string): string | undefined {
  return storyPartRefusal(card.replace(LOG_BUTTON, ""), title);
}

function drawn(
  definition: CardSectionDefinition,
  data: ReturnType<typeof liveValidationData>,
): SavedCardSection {
  const { card, markdown, foot } = fillRecordSection(definition, data);
  const { declaration } = definition;
  return {
    id: declaration.id,
    title: declaration.title,
    place: declaration.place,
    ...(declaration.order === undefined ? {} : { order: declaration.order }),
    card,
    markdown,
    ...(foot ? { foot } : {}),
  };
}

/**
 * The Live validation section, drawn each time the host draws the card or
 * the pull request, since the card joins the record's kept files when it is
 * drawn. A runbook's replacement draws in place of the app's default; one
 * whose schema refuses the record's data or whose card cannot be held
 * draws the default instead, so the record is always shown, and `fallback`
 * says why.
 */
export function liveValidationDrawing(
  summary: LiveValidationSummary,
  lookup?: RecordSectionLookup,
): { section: SavedCardSection; fallback?: { title: string; problem: string } } {
  const data = liveValidationData(summary);
  const replacement = lookup?.("live-validation");
  const own = () => drawn(appCardSection("live-validation"), data);
  if (!replacement) return { section: own() };
  const refusal =
    sectionDataRefusal(replacement, data.card) ?? sectionDataRefusal(replacement, data.markdown);
  if (refusal)
    return { section: own(), fallback: { title: replacement.declaration.title, problem: refusal } };
  const section = drawn(replacement, data);
  const problem = replacementRefusal(section.card, section.title);
  return problem ? { section: own(), fallback: { title: section.title, problem } } : { section };
}

export function liveValidationSection(
  summary: LiveValidationSummary,
  lookup?: RecordSectionLookup,
): SavedCardSection {
  return liveValidationDrawing(summary, lookup).section;
}

/** The sections a story draws from the host's records, each at its place. */
export function recordSections(
  story: Pick<ChangePresentation, "liveValidation">,
  lookup?: RecordSectionLookup,
): SavedCardSection[] {
  return story.liveValidation ? [liveValidationSection(story.liveValidation, lookup)] : [];
}

/**
 * What prepare_change's answer adds when a runbook's section for a record
 * cannot draw the story's record, so its card and pull request draw the
 * app's own: the reason, for the crewmate to report, since the story itself
 * is fine; undefined when nothing falls back.
 */
export function recordFallbackWords(
  story: Pick<ChangePresentation, "liveValidation">,
  lookup?: RecordSectionLookup,
): string | undefined {
  const fallback =
    story.liveValidation && liveValidationDrawing(story.liveValidation, lookup).fallback;
  return fallback
    ? // i18n-exempt: served to the crewmate as a tool answer
      `The runbook's ${fallback.title} section cannot draw this change's record, so its merge card and pull request show the app's own: ${fallback.problem} Report this to the first mate; the runbook's files need the fix.`
    : undefined;
}
