import { fileSizeWords } from "@shared/attachments";
import * as m from "@shared/i18n/messages.generated";
import { KEPT_FILES_LENGTHS, KEPT_FILES_MS, type KeptFilesLength } from "@shared/keptFiles";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../design";
import { focusWithRing } from "../design/focus";
import { SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

/** Each length's words in the row's select and its question. */
export function keptFilesLengthWords(length: KeptFilesLength): string {
  switch (length) {
    case "week":
      return m.settingsGeneralKeptFilesWeek();
    case "30-days":
      return m.settingsGeneralKeptFiles30Days();
    case "90-days":
      return m.settingsGeneralKeptFiles90Days();
    case "year":
      return m.settingsGeneralKeptFilesYear();
    case "forever":
      return m.settingsGeneralKeptFilesForever();
  }
}

type Asking = { kind: "shorter"; length: KeptFilesLength; count: number } | { kind: "remove" };

/**
 * Keep a closed task's working files, in Settings → General above Purge
 * task data (docs/task-retention.md, "Keeping working files longer";
 * INF-8658): how long a closed task's evidence, temporary folder and
 * scratch stay, what is kept now, the folder, and Remove. A shorter time
 * that would delete kept files, and Remove, ask once on the row itself,
 * with the choice that keeps them focused so Enter never deletes.
 */
export function KeptFilesRow({ remote, purges = 0 }: { remote: boolean; purges?: number }) {
  const save = useSettingSave(() => window.infinitary.retention.keptFiles());
  const view = save.value;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const lengthRef = useRef<HTMLSelectElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  // Where focus goes back when the question closes: the control that asked it.
  const answered = useRef<Asking["kind"] | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: purges counts Purge task data's runs, which delete kept files, so the row reads them again
  useEffect(() => {
    void save.refresh();
  }, [save.refresh, purges]);
  useLayoutEffect(() => {
    if (asking) {
      if (keep.current) focusWithRing(keep.current);
      return;
    }
    const from = answered.current;
    answered.current = null;
    if (!from) return;
    // Remove's button is gone once nothing is kept; the length select is always there.
    const back = (from === "remove" ? removeRef.current : null) ?? lengthRef.current;
    if (back) focusWithRing(back);
  }, [asking]);
  const close = () => {
    answered.current = asking?.kind ?? null;
    setAsking(null);
  };

  const choose = (length: KeptFilesLength) => {
    if (!view || length === view.length) return;
    // Only a shorter time can end kept files' time; it says how many go and asks once.
    const goesNow = view.goes[length];
    if (KEPT_FILES_MS[length] < KEPT_FILES_MS[view.length] && goesNow > 0) {
      setAsking({ kind: "shorter", length, count: goesNow });
      return;
    }
    void save.save(() => window.infinitary.retention.setKeptFiles(length));
  };
  const confirm = () => {
    if (!asking) return;
    const run =
      asking.kind === "remove"
        ? () => window.infinitary.retention.removeKeptFiles()
        : () => window.infinitary.retention.setKeptFiles(asking.length);
    void save.save(run).finally(close);
  };
  const open = () => {
    setOpening(null);
    void window.infinitary.retention
      .openKeptFiles()
      .catch((caught: unknown) =>
        setOpening(caught instanceof Error ? caught.message : String(caught)),
      );
  };

  const held =
    view && view.tasks > 0
      ? m.settingsGeneralKeptFilesHeld({ count: view.tasks, size: fileSizeWords(view.bytes) })
      : null;

  return (
    <SettingRow
      id="kept-working-files"
      error={save.error ?? opening}
      title={m.settingsGeneralKeptFiles()}
      description={
        <>
          {m.settingsGeneralKeptFilesDescription()}
          {held ? (
            <span data-kept-files-held="" style={{ display: "block" }}>
              {held}
            </span>
          ) : null}
        </>
      }
      detail={
        asking ? (
          <div
            data-kept-files-question=""
            style={{ display: "grid", gap: "var(--space-2)", marginBlockStart: "var(--space-3)" }}
          >
            <div style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--fg-1)" }}>
              {asking.kind === "remove"
                ? m.settingsGeneralKeptFilesRemoveQuestion()
                : m.settingsGeneralKeptFilesShorterQuestion({
                    count: asking.count,
                    length: keptFilesLengthWords(asking.length),
                  })}
            </div>
            <span style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
              <Button
                variant="secondary"
                size="sm"
                ref={keep}
                disabled={save.saving}
                onClick={close}
              >
                {m.settingsGeneralKeptFilesKeep()}
              </Button>
              <Button variant="danger" size="sm" onClick={confirm} pending={save.saving}>
                {asking.kind === "remove"
                  ? m.settingsGeneralKeptFilesRemoveConfirm()
                  : m.settingsGeneralKeptFilesShorterConfirm()}
              </Button>
            </span>
          </div>
        ) : undefined
      }
      control={
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "var(--space-2)",
            flexShrink: 0,
          }}
        >
          {/* The folder is on the first mate's computer: only its own window opens it. */}
          {!remote && view && view.tasks > 0 && (
            <Button variant="ghost" size="sm" onClick={open}>
              {m.settingsGeneralKeptFilesOpen()}
            </Button>
          )}
          {view && view.tasks > 0 && (
            <Button
              variant="ghost"
              size="sm"
              ref={removeRef}
              disabled={asking !== null}
              onClick={() => setAsking({ kind: "remove" })}
            >
              {m.settingsGeneralKeptFilesRemove()}
            </Button>
          )}
          <select
            ref={lengthRef}
            aria-label={m.settingsGeneralKeptFilesLength()}
            disabled={!view || save.saving || asking !== null}
            value={asking?.kind === "shorter" ? asking.length : (view?.length ?? "week")}
            onChange={(event) => choose(event.target.value as KeptFilesLength)}
            style={{
              fontSize: "var(--text-sm)",
              color: "var(--fg-1)",
              background: "var(--bg-2)",
              border: "1px solid var(--line-1)",
              borderRadius: "var(--radius-m)",
              padding: "var(--space-2) var(--space-3)",
            }}
          >
            {KEPT_FILES_LENGTHS.map((length) => (
              <option key={length} value={length}>
                {keptFilesLengthWords(length)}
              </option>
            ))}
          </select>
        </span>
      }
    />
  );
}
