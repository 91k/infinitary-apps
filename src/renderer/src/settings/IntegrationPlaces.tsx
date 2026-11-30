import * as m from "@shared/i18n/messages.generated";
import { type IntegrationPlacesView, type IntegrationView, placeWords } from "@shared/integrations";
import { Button } from "../design";

/**
 * The places an action always runs in (INF-7339 piece 2), each a row under
 * the action with its Remove, which the keyboard reaches as any button.
 */
export function ActionPlaces({
  integration,
  action,
  places,
  onForget,
}: {
  integration: IntegrationView;
  action: string;
  places: IntegrationPlacesView["places"];
  onForget: (action: string, scope: string) => void;
}) {
  const kept = places.filter(
    (place) => place.integration === integration.id && place.action === action,
  );
  return kept.map((place) => {
    const words = placeWords(place);
    return (
      <li
        key={`place-${action}-${place.scope}`}
        className="fm-integrations-place"
        data-integration-place={place.scope}
        data-integration-place-action={action}
      >
        <span className="fm-integrations-place-kind">{m.settingsIntegrationsPlace()}</span>
        <span className="fm-integrations-place-words">{words}</span>
        <Button
          variant="ghost"
          size="sm"
          aria-description={m.settingsIntegrationsPlaceRemoveLabel({ place: words })}
          onClick={() => onForget(action, place.scope)}
        >
          {m.settingsIntegrationsPlaceRemove()}
        </Button>
      </li>
    );
  });
}

/** Each open task's yeses on this connection, by task; each ends when its task closes. */
export function TaskYeses({
  integration,
  tasks,
}: {
  integration: IntegrationView;
  tasks: IntegrationPlacesView["tasks"];
}) {
  const label = (name: string) =>
    integration.actions.find((action) => action.name === name)?.label ?? name;
  const shown = tasks.flatMap((task) => {
    const yeses = task.yeses.filter((yes) => yes.integration === integration.id);
    return yeses.length ? [{ ...task, yeses }] : [];
  });
  if (!shown.length) return null;
  return (
    <section className="fm-integrations-task-yeses" data-integration-task-yeses={integration.id}>
      <div className="fm-integrations-keys-head">
        {m.settingsIntegrationsTaskYeses()} · {m.settingsIntegrationsTaskYesesNote()}
      </div>
      <ul>
        {shown.map((task) => (
          <li key={task.task} data-integration-task-yes={task.key ?? task.task}>
            <span className="fm-integrations-task-yes-title">
              {task.key ? <span className="inf-mono">{task.key}</span> : null} {task.title}
            </span>
            {task.yeses.map((yes) => (
              <span
                key={`${yes.action}-${yes.words}`}
                className="fm-integrations-task-yes-line"
                data-integration-task-yes-action={yes.action}
              >
                {m.settingsIntegrationsTaskYes({
                  action: label(yes.action),
                  place: placeWords(yes),
                })}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
