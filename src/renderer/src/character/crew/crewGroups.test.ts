import type { DeviceView } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { describe, expect, it } from "vitest";
import { ComputerOrbits, HOME_COMPUTER } from "./computers";
import {
  builtInProject,
  type CrewGroupingInput,
  type GroupProject,
  groupOf,
  groupPlanOf,
} from "./crewGroups";
import { applyCrewEvent } from "./crewSignal";
import { lightFrame, OUT_OF_FOCUS_LIGHT, restedLight } from "./focusLight";

// Grouping the crew animation by project (docs/crew-orbits.md, "Grouping by
// project"), as the captain approved it on INF-6955: the middle ring holds the
// only project of their own with crew, else the focused one; "the default
// built-in projects should always stay with first mate"; an away computer's
// crew keep its frozen group.

const PROJECTS: GroupProject[] = [
  { id: "scratch", name: "Scratch", builtIn: true },
  { id: "workspace", name: "Workspace", builtIn: true },
  { id: "website", name: "website", builtIn: false },
  { id: "shop", name: "shop", builtIn: false },
];
const PROJECT_OF: Record<string, string> = {
  "web-home": "website",
  "web-studio": "website",
  "shop-home": "shop",
  "shop-studio": "shop",
  "scratch-studio": "scratch",
  "workspace-home": "workspace",
  "web-away": "website",
};
const input = (focus: string | null = null): CrewGroupingInput => ({
  grouping: "project",
  projects: PROJECTS,
  projectOf: (id) => PROJECT_OF[id],
  focus,
});
const crewAt = (id: string) => ({
  id,
  computer: id.endsWith("-home") ? HOME_COMPUTER : id.endsWith("-studio") ? "studio" : "away-mac",
  away: id.endsWith("-away"),
});
const groupsOf = (focus: string | null, ids: string[]) => {
  const crew = ids.map(crewAt);
  const plan = groupPlanOf(input(focus), crew);
  if (!plan) throw new Error("Expected a plan");
  return {
    plan,
    groups: Object.fromEntries(crew.map((cm) => [cm.id, groupOf(plan, input(focus), cm)])),
  };
};

describe("the group rule", () => {
  it("names Scratch and the app's own workspace built in, as the project pill does", () => {
    expect(builtInProject({ repo: null })).toBe(true);
    expect(builtInProject({ repo: { kind: "personal" } })).toBe(true);
    expect(builtInProject({ repo: { kind: "project" } })).toBe(false);
    expect(builtInProject({ repo: {} })).toBe(false);
  });

  it("groups by computer while the switch is off", () => {
    expect(groupPlanOf({ ...input(), grouping: "computer" }, [crewAt("web-home")])).toBeNull();
  });

  it("seats the only project of the person's own with crew, and the built-in ones, with the first mate", () => {
    const { plan, groups } = groupsOf(null, [
      "web-home",
      "web-studio",
      "scratch-studio",
      "workspace-home",
    ]);
    expect(plan).toEqual({ middle: "website", groups: [] });
    expect(new Set(Object.values(groups))).toEqual(new Set([HOME_COMPUTER]));
  });

  it("gives each of two projects a group in the board's order, with nothing focused", () => {
    const { plan, groups } = groupsOf(null, ["shop-home", "web-studio", "scratch-studio"]);
    expect(plan).toEqual({
      middle: null,
      groups: [
        { id: "project:website", name: "website" },
        { id: "project:shop", name: "shop" },
      ],
    });
    expect(groups).toEqual({
      "shop-home": "project:shop",
      "web-studio": "project:website",
      "scratch-studio": HOME_COMPUTER,
    });
  });

  it("seats the focused project with the first mate, but never a built-in one", () => {
    expect(groupsOf("shop", ["web-home", "shop-studio"]).groups).toEqual({
      "web-home": "project:website",
      "shop-studio": HOME_COMPUTER,
    });
    expect(groupsOf("scratch", ["web-home", "shop-studio"]).plan.middle).toBeNull();
  });

  it("keeps an away computer's crew in that computer's group", () => {
    const { groups } = groupsOf(null, ["web-home", "shop-studio", "web-away"]);
    expect(groups["web-away"]).toBe("away-mac");
  });

  // A crewmate's spawn reaches the stage before its board row, so a start
  // must not regroup everyone else.
  it("keeps a crewmate whose project the board does not name yet in its computer's group, and the others in theirs", () => {
    const starting = {
      ...input(),
      projectOf: (id: string) => (id === "shop-studio" ? undefined : PROJECT_OF[id]),
    };
    const crew = [crewAt("web-home"), crewAt("shop-home"), crewAt("shop-studio")];
    const plan = groupPlanOf(starting, crew);
    if (!plan) throw new Error("Expected a plan");
    expect(crew.map((cm) => groupOf(plan, starting, cm))).toEqual([
      "project:website",
      "project:shop",
      "studio",
    ]);
  });

  it("groups by computer while the board names no projects", () => {
    expect(groupPlanOf({ ...input(), projects: [] }, [crewAt("web-home")])).toBeNull();
  });
});

const device = (id: string, patch: Partial<DeviceView> = {}): DeviceView => ({
  id,
  kind: "work",
  name: `Computer ${id}`,
  pairedAt: id === "studio" ? 1 : 2,
  inReach: true,
  ...patch,
});
function stage(ids: string[], focus: string | null = null, grouping = input(focus)) {
  const model = new ComputerOrbits(0);
  model.configure([device("studio"), device("away-mac", { inReach: false })]);
  for (const id of ids) {
    const at = crewAt(id).computer;
    model.setPlacement(id, at === HOME_COMPUTER ? null : at);
    model.spawn(id, "working", 0, true, "high");
  }
  model.settleBootRoster(0);
  model.setGrouping(grouping);
  return model;
}
const clusterOf = (model: ComputerOrbits, id: string) =>
  model.update(0, true).crew.find((c) => c.id === id)?.computerId;

describe("the stage grouped by project", () => {
  it("draws one project's crew from two computers in one group named for the project", () => {
    const model = stage(["web-home", "web-studio", "shop-home"]);
    expect(clusterOf(model, "web-home")).toBe("project:website");
    expect(clusterOf(model, "web-studio")).toBe("project:website");
    expect(clusterOf(model, "shop-home")).toBe("project:shop");
    expect(model.clusters().map((c) => [c.id, c.name])).toEqual([
      [HOME_COMPUTER, ""],
      ["project:website", "website"],
      ["project:shop", "shop"],
    ]);
  });

  // The captain's answer on the review of INF-6955's build: the first mate's
  // ring is named for the project sitting there, else it has no name.
  it("names the first mate's ring for the middle project sitting there, and leaves it unnamed with none", () => {
    const labels = (model: ComputerOrbits) => {
      model.update(0, true);
      return model.labeled().map((c) => [c.id, c.name]);
    };
    const focused = stage(["web-home", "shop-studio", "scratch-studio"], "shop");
    expect(labels(focused)).toEqual([
      [HOME_COMPUTER, "shop"],
      ["project:website", "website"],
    ]);
    const none = stage(["web-home", "shop-studio", "scratch-studio"]);
    expect(labels(none)).toEqual([
      ["project:website", "website"],
      ["project:shop", "shop"],
    ]);
    const empty = stage(["web-home", "scratch-studio"], "shop");
    expect(labels(empty)).toEqual([]);
    // The focused project is the middle one while two others have crew, but
    // none of its own crew are on the stage, so nothing of it sits in the ring.
    const docs = { id: "docs", name: "docs", builtIn: false };
    const unseated = stage(["web-home", "shop-studio", "scratch-studio"], null, {
      ...input("docs"),
      projects: [...PROJECTS, docs],
    });
    expect(labels(unseated)).toEqual([
      ["project:website", "website"],
      ["project:shop", "shop"],
    ]);
  });

  it("keeps an away computer's frozen group beside the project groups", () => {
    const model = stage(["web-home", "shop-studio", "web-away"]);
    const away = model.clusters().find((c) => c.id === "away-mac");
    expect(away).toMatchObject({ name: "Computer away-mac", reachable: false });
    expect(clusterOf(model, "web-away")).toBe("away-mac");
  });

  it("keeps a starting crewmate on its computer's group until the board names its project", () => {
    const starting = {
      ...input(),
      projectOf: (id: string) => (id === "shop-studio" ? undefined : PROJECT_OF[id]),
    };
    const model = stage(["web-home", "shop-home", "shop-studio"], null, starting);
    expect(clusterOf(model, "web-home")).toBe("project:website");
    expect(clusterOf(model, "shop-studio")).toBe("studio");
    expect(model.clusters().map((c) => c.id)).toEqual([
      HOME_COMPUTER,
      "project:website",
      "project:shop",
      "studio",
    ]);
    model.setGrouping(input());
    expect(clusterOf(model, "shop-studio")).toBe("project:shop");
  });

  // The captain's report (INF-7762): grouped by project, a new crewmate
  // seemed to start for a split second and vanish, shifting the whole stage.
  // Its start's change reaches the stage before the board names its project.
  it.each([
    {
      roster: ["web-home", "shop-home"],
      seat: "project:website",
      groups: ["project:website", "project:shop"],
    },
    { roster: ["web-home"], seat: HOME_COMPUTER, groups: [] },
  ])(
    "seats a starting crewmate in its project's group from its start's change, before the board names it ($seat)",
    ({ roster, seat, groups }) => {
      const model = stage(roster, null, {
        ...input(),
        projectOf: (id) => (id === "web-studio" ? undefined : PROJECT_OF[id]),
      });
      model.update(0, true);
      const start: FmEvent = {
        type: "task_changed",
        taskId: "web-studio",
        key: "WEB-2",
        kind: "work",
        status: "active",
        from: null,
        activity: "starting",
        tier: null,
        reviewOf: null,
        executionDeviceId: "studio",
        projectId: "website",
        closedReason: null,
        seq: 2,
      };
      applyCrewEvent(model, start, 16);
      for (let now = 16; now < 400; now += 16) {
        expect(model.update(now).crew.some((c) => c.id === "web-studio")).toBe(true);
        expect(model.groupOf("web-studio")).toBe(seat);
        expect(model.clusters().map((c) => c.id)).toEqual(
          groups.length ? [HOME_COMPUTER, ...groups] : [],
        );
      }
    },
  );

  it("draws one project's crew on the first mate's own ring alone, as a stage of one computer", () => {
    const model = stage(["web-home", "web-studio"]);
    expect(model.multiple).toBe(false);
    expect(model.clusters()).toEqual([]);
    expect(model.groupOf("web-studio")).toBe(HOME_COMPUTER);
  });

  it("draws a program whose parts run on two computers once, in its project's group", () => {
    const model = stage(["web-home", "web-studio", "shop-home"]);
    const parts = ["web-home", "web-studio"].map((id) => ({ id, state: "live" as const }));
    model.setPrograms([{ id: "program", state: "live", parts }], 0);
    expect(model.update(0, true).programs.filter((p) => p.id === "program")).toHaveLength(1);
    model.setGrouping(null);
    expect(model.update(0, true).programs.filter((p) => p.id === "program")).toHaveLength(2);
  });

  // The approved plan keeps the fall home's path and trip, so the cue must
  // reach the first mate once it lands.
  it("keeps a project group on the stage until its last crewmate's fall home lands", () => {
    const model = stage(["web-home", "shop-home", "shop-studio"]);
    model.update(0);
    model.takeCues();
    model.leave("web-home", "home", 16);
    expect(model.clusters().some((c) => c.id === "project:website")).toBe(true);
    const cues = [];
    for (let now = 32; now < 2000; now += 16) {
      model.update(now);
      cues.push(...model.takeCues());
    }
    expect(model.has("web-home")).toBe(false);
    expect(cues).toContainEqual({ kind: "receive" });
  });

  // The approved plan: "The spark and the fall home keep the remote path and
  // trip". A closing task's board row goes before its leave arrives.
  it("keeps a crewmate in its project group when the board stops naming it, so it falls home from there", () => {
    const model = stage(["web-home", "shop-home", "shop-studio"]);
    model.update(0);
    model.takeCues();
    model.setGrouping({
      ...input(),
      projectOf: (id) => (id === "web-home" ? undefined : PROJECT_OF[id]),
    });
    expect(clusterOf(model, "web-home")).toBe("project:website");
    model.leave("web-home", "home", 16);
    expect(model.clusters().some((c) => c.id === "project:website")).toBe(true);
    const cues = [];
    for (let now = 32; now < 2000; now += 16) {
      model.update(now);
      cues.push(...model.takeCues());
    }
    expect(model.has("web-home")).toBe(false);
    expect(cues).toContainEqual({ kind: "receive" });
  });

  // A start's spawn can reach the stage before its placement and its board
  // row: a crewmate the board never named follows its placement to its
  // computer's group.
  it("moves a crewmate the board has not named yet to its computer's group when its placement arrives", () => {
    const model = stage(["web-home", "shop-home"]);
    model.setGrouping({
      ...input(),
      projectOf: (id) => (id === "web-studio" ? undefined : PROJECT_OF[id]),
    });
    model.spawn("web-studio", "working", 0, false, "high");
    expect(model.isHome("web-studio")).toBe(true);
    model.setPlacement("web-studio", "studio");
    expect(clusterOf(model, "web-studio")).toBe("studio");
  });

  // The same plan sentence for the first mate's ring: a built-in project's
  // crewmate and the focused middle project's, both on another computer.
  it.each(["scratch-studio", "web-studio"])(
    "keeps %s on the first mate's ring when the board stops naming it, so it falls home from there",
    (closing) => {
      const model = stage(["scratch-studio", "web-studio", "web-home", "shop-home"], "website");
      model.update(0);
      model.takeCues();
      expect(clusterOf(model, closing)).toBe(HOME_COMPUTER);
      model.setGrouping({
        ...input("website"),
        projectOf: (id) => (id === closing ? undefined : PROJECT_OF[id]),
      });
      expect(clusterOf(model, closing)).toBe(HOME_COMPUTER);
      model.leave(closing, "home", 16);
      expect(model.clusters().some((c) => c.id === "studio")).toBe(false);
      const cues = [];
      for (let now = 32; now < 2000; now += 16) {
        model.update(now);
        cues.push(...model.takeCues());
      }
      expect(model.has(closing)).toBe(false);
      expect(cues).toContainEqual({ kind: "receive" });
    },
  );

  // The captain's report on INF-7599: after picking a project, crew waiting on
  // checks or the batch glowed as working until each task next changed.
  it("keeps each moved crewmate's wait when picking a project moves it to the first mate's ring", () => {
    const model = stage(["web-home", "web-studio", "shop-home"]);
    model.setWait("web-home", "checks");
    model.setWait("web-studio", "batch");
    const look = (id: string) => {
      const c = model.update(0, true).crew.find((each) => each.id === id);
      return { group: c?.computerId, work: c?.work, wait: c?.wait, batch: c?.batch === true };
    };
    expect(look("web-home")).toEqual({ group: "project:website", work: 0, wait: 1, batch: false });
    expect(look("web-studio")).toEqual({ group: "project:website", work: 0, wait: 1, batch: true });
    model.setGrouping(input("website"));
    expect(look("web-home")).toEqual({ group: HOME_COMPUTER, work: 0, wait: 1, batch: false });
    expect(look("web-studio")).toEqual({ group: HOME_COMPUTER, work: 0, wait: 1, batch: true });
  });

  it("goes back to each computer's group when the switch turns off", () => {
    const model = stage(["web-home", "web-studio", "shop-home"]);
    model.setGrouping(null);
    expect(clusterOf(model, "web-studio")).toBe("studio");
    expect(clusterOf(model, "web-home")).toBe(HOME_COMPUTER);
  });

  it("lights the rested crewmate's computer's crew across every group", () => {
    const model = stage(["web-home", "shop-home", "web-studio"]);
    const frame = model.update(0, true);
    const lit = lightFrame(
      frame,
      restedLight({ project: null, projectOf: (id) => PROJECT_OF[id] }, "web-studio", (id) =>
        model.computerOf(id),
      ),
      new Map(),
      0,
      0,
    );
    const alpha = (f: typeof frame, id: string) =>
      f.crew.find((c) => c.id === id)?.alpha ?? Number.NaN;
    expect(alpha(lit, "web-studio")).toBe(alpha(frame, "web-studio"));
    expect(alpha(lit, "web-home")).toBeCloseTo(alpha(frame, "web-home") * OUT_OF_FOCUS_LIGHT);
    expect(alpha(lit, "shop-home")).toBeCloseTo(alpha(frame, "shop-home") * OUT_OF_FOCUS_LIGHT);
  });
});
