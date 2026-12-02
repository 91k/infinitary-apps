import { randomUUID } from "node:crypto";
import type { ComputerResourcesView } from "@shared/resources";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { TypedWake } from "../orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { DiskWarning, type DiskWarningVolume } from "./diskWarning";

it("tells one warning across home restart, waits for confirmed clear, and tells a later warning", () => {
  // INF-7973: one home notice per warning and a 30-minute quiet stretch, read back from the inbox.
  const db = freshDatabase();
  const inbox = new InboxStore(db);
  const activity: boolean[] = [];
  const wakes: TypedWake[] = [];
  const GIB = 1024 ** 3;
  let at = 0;
  const wallNow = () => Date.parse("2026-11-30T10:00:00Z") + at;
  const start = () =>
    new DiskWarning({
      notify: (wake) => {
        const row = inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "scheduled");
        if (row !== null) wakes.push(wake);
        return row;
      },
      activity: ({ filling }) => activity.push(filling),
      heard: (prefix) => new InboxStore(db).wokenNames("", prefix),
      remember: (name) => inbox.recordOnce("", name),
      openTask: (id) => id === "479823ee" || id === "54246eef",
      now: () => at,
      wallNow,
    });
  let watch = start();
  const epoch = randomUUID();
  let sequence = 0;
  const read = (state?: DiskWarningVolume["state"] | "omitted", other?: DiskWarningVolume) => {
    const view: ComputerResourcesView = {
      computers: [
        {
          computerId: null,
          label: "This Mac",
          reading:
            state === undefined
              ? { status: "unknown", reason: "out-of-reach" }
              : {
                  status: "fresh",
                  ageMs: 0,
                  observation: {
                    status: "sampled",
                    epoch,
                    sequence: ++sequence,
                    sampleMs: 250,
                    cpu: { logicalCpus: 8, idleFraction: 0.5 },
                    memory: { totalBytes: 16 * GIB, freeBytes: 3 * GIB },
                    ...(state !== "omitted"
                      ? {
                          disk: {
                            incomplete: false,
                            volumes: [
                              {
                                id: 1,
                                state,
                                freeBytes: (state === "low" ? 10 : 38) * GIB,
                                totalBytes: 256 * GIB,
                                diagnosing: false,
                                growth: [],
                              },
                              ...(other ? [other] : []),
                            ],
                          },
                        }
                      : {}),
                  },
                },
        },
      ],
    };
    watch.observe(view);
  };
  try {
    // INF-7973: include all volumes already qualifying when the first warning starts.
    const filling: DiskWarningVolume = {
      id: 2,
      state: "filling",
      freeBytes: 202.5 * GIB,
      totalBytes: 256 * GIB,
      diagnosing: true,
      growth: [],
    };
    read("low", filling);
    expect(wakes).toHaveLength(0);
    const writer = {
      kind: "task-file" as const,
      taskId: "479823ee",
      root: "temp" as const,
      program: "ffmpeg",
      path: "preview.mp4",
      sizeBytes: GIB,
      growthBytesPerMinute: GIB / 4,
      readsItToo: false,
    };
    const ready = { ...filling, diagnosing: false };
    const newWriter = { ...writer, taskId: "54246eef", path: "capture.mp4" };
    const folderLead = {
      kind: "task-folder" as const,
      basis: "allocated" as const,
      taskId: newWriter.taskId,
      root: "temp" as const,
      sizeBytes: GIB,
      growthBytesPerMinute: GIB / 4,
    };
    read("low", { ...ready, growth: [writer, folderLead] });
    expect(wakes[0]?.facts).toMatchObject({
      kind: "disk-filling",
      volumes: [{ id: 1 }, { id: 2 }],
    });
    watch = start();
    at += 2_000;
    read("low", { ...ready, growth: [writer] });
    expect(activity).toEqual([true]);
    expect(wakes.map((wake) => wake.facts.kind)).toEqual(["disk-filling"]);
    const first = `home:${wallNow() - 2_000}`;
    expect(inbox.wokenNames("", "disk-warning:")).toEqual([`disk-warning:${first}`]);
    // A folder lead at onset must not suppress a confirmed file from that task after restart.
    read("low", { ...ready, growth: [folderLead] });
    expect(wakes).toHaveLength(1);
    read("low", { ...ready, growth: [newWriter] });
    expect(wakes[1]?.facts).toEqual({
      kind: "disk-writer-confirmed",
      computerId: null,
      label: "This Mac",
      warningId: `disk-warning:${first}`,
      writer: newWriter,
    });
    watch = start();
    read("low", { ...ready, growth: [newWriter] });
    expect(wakes).toHaveLength(2);
    expect(activity).toEqual([true]);
    const sampleClear = (samples: number) => {
      for (let i = 0; i < samples; i++) {
        at += 2_000;
        read("normal");
      }
    };
    sampleClear(900);
    expect(inbox.wokenNames("", "disk-clear:")).toEqual([]);
    at += 2_000;
    read();
    sampleClear(900);
    expect(inbox.wokenNames("", "disk-clear:")).toEqual([]);
    // Full resource sampling can finish before disk discovery, so a successful reply can omit disk facts.
    at += 2_000;
    read("omitted");
    expect(inbox.wokenNames("", "disk-clear:")).toEqual([]);
    sampleClear(1);
    expect(inbox.wokenNames("", "disk-clear:")).toEqual([`disk-clear:${first}`]);
    at += 2_000;
    read("filling");
    expect(wakes.map((wake) => wake.facts.kind)).toEqual([
      "disk-filling",
      "disk-writer-confirmed",
      "disk-warning-ended",
      "disk-filling",
    ]);
    expect(activity).toEqual([true, true]);
  } finally {
    db.close();
  }
});
