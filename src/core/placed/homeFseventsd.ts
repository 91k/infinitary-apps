import { FSEVENTSD_RESTART_ORDER, fseventsdRestartResultSchema } from "@shared/resources";
import { askedFromAView, askingView } from "../askedFromAView";
import { askedFromTheCommand } from "../askedFromTheCommand";
import type { HomeDevices } from "../devices/homeDevices";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { StandIns } from "../standIns";
import type { SettingsStore } from "../storage/settingsStore";
import { FseventsdCards } from "./fseventsdCards";
import { requestFseventsdRestart } from "./fseventsdRestart";

export function startHomeFseventsd({
  sourceComputer,
  supervisor,
  settings,
  standIns,
  homeDevices,
}: {
  sourceComputer: string;
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps">;
  settings: Pick<SettingsStore, "fseventsdRestartPending" | "setFseventsdRestartPending">;
  standIns: Pick<StandIns, "isolatedResources" | "fseventsdFixture" | "fseventsdFixturePrompt">;
  homeDevices: Pick<HomeDevices, "pairing" | "work">;
}): FseventsdCards {
  const { work: workDevices } = homeDevices;
  const fileEvents = new FseventsdCards({
    homeName: sourceComputer,
    raise: (card, options) => supervisor.cards.hostCards.raiseHostCard(card, options),
    chosen: (id) => supervisor.cards.chosenAction(id),
    pending: (id) => settings.fseventsdRestartPending(id),
    keepPending: (id, incident) => settings.setFseventsdRestartPending(id, incident),
    withdraw: (id) => supervisor.cards.hostCards.withdrawHostCard(id, "fseventsd-reading-ended"),
    inFrontOf: (computerId) => {
      if (
        askedFromTheCommand() ||
        (computerId === null && standIns.isolatedResources && !standIns.fseventsdFixture)
      )
        return false;
      const view = askingView();
      const device = view
        ? homeDevices.pairing.list().find((entry) => entry.id === view)
        : undefined;
      if (computerId === null)
        return !askedFromAView() || (device?.system === "macos" && device.onThisMac === true);
      return device?.system === "macos" && view === computerId;
    },
    restart: async (computerId, { pid, started }) => {
      if (computerId === null) {
        if (standIns.isolatedResources && !standIns.fseventsdFixture) return "failed";
        return requestFseventsdRestart(
          { pid, started },
          standIns.fseventsdFixture,
          standIns.fseventsdFixturePrompt,
        );
      }
      const raw = await workDevices.ask(computerId, FSEVENTSD_RESTART_ORDER, [{ pid, started }]);
      return fseventsdRestartResultSchema.parse(raw);
    },
  });
  fileEvents.restore(supervisor.cards.values());
  supervisor.hostOps.setFseventsd(fileEvents);
  return fileEvents;
}
