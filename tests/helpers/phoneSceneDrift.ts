import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";

/** Crew on this computer whose drawing fits an iPhone 16's stage beside one round of the message area (549 pt) and not
 * beside two (509 pt), so the close that shows the older round gives the scroller its up-and-down axis, the move INF-7473
 * found drifts the first mate right; INF-7473 measured twelve crew drawing 433 pt, short of both. */
const CREW = 24;

/**
 * INF-7472: the scene-drift part's home. Each call raises the next of the
 * first mate's cards with one Got it choice; the first call also seeds
 * twenty-four crewmates on this computer and closes every other card unanswered. The
 * captain's press on each card closes it and adds a round to the message
 * area, so from the second close on the message area grows as the card
 * leaves. Answers the card's title and its choice's id.
 */
export function phoneSceneDrift(core: Core) {
  let raised = 0;
  return async function next(): Promise<{
    title: string;
    action: string;
    crew: string[];
  }> {
    const crew = Array.from({ length: CREW }, (_, i) => `phone-drift-crew-${i + 1}`);
    if (raised === 0) {
      // Closed, never answered: an answer would be a round of its own, and the first close must add the only one.
      for (const card of await core.dispatch("inf:cards:list", []))
        await core.dispatch("inf:cards:close", [card.id]);
      for (const [i, id] of crew.entries())
        seedTask(core.services.tasks, {
          id,
          title: `Check harbour buoy ${i + 1}`,
          status: "idle",
          startPolicy: "on-request",
        });
    }
    raised += 1;
    const title = `Harbour buoy report ${raised}`;
    core.services.supervisor.addFirstmateCard({
      id: `phone-drift-${raised}`,
      title,
      body: `<p>Buoy ${raised} reads its tide height again.</p>`,
      actions: [{ id: "seen", label: "Got it", default: true }],
    });
    core.services.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
    core.services.supervisor.cards.flushBroadcast();
    return { title, action: "seen", crew };
  };
}
