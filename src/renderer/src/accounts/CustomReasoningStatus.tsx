import {
  type CustomApiView,
  type CustomCapabilityProfile,
  type CustomReasoningWay,
  type CustomStatedReasoning,
  customExactProfile,
  customReasoningSwitch,
} from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import { Badge } from "../design";

export function CustomReasoningStatus({
  way,
  reasonsOnItsOwn,
  checkedFind,
}: {
  way?: CustomReasoningWay;
  reasonsOnItsOwn?: boolean;
  checkedFind?: boolean;
}) {
  if (way)
    return (
      <Badge tone="ok">
        {customReasoningSwitch(way)
          ? m.accountsCustomApiReasoningSwitch()
          : m.accountsCustomApiReasoningFollows()}
      </Badge>
    );
  if (reasonsOnItsOwn) return <Badge>{m.accountsCustomApiReasonsOnItsOwn()}</Badge>;
  return checkedFind ? <Badge>{m.accountsCustomApiReasoningOff()}</Badge> : null;
}

function customReasoningWayLabel(way: CustomReasoningWay): string {
  switch (way) {
    case "effort":
      return m.accountsCustomApiReasoningWayEffort();
    case "chat-template":
      return m.accountsCustomApiReasoningWayChatTemplate();
    case "top-level":
      return m.accountsCustomApiReasoningWayTopLevel();
    case "deepseek":
      return m.accountsCustomApiReasoningWayDeepSeek();
    case "responses":
      return "Responses"; // i18n-exempt: API protocol name
    case "messages":
      return "Anthropic Messages"; // i18n-exempt: API protocol name
  }
}

type ProfileChoice = { reasoningProfile?: string; reasoningChoice?: "find" | "own" };
type ReasoningLine = ProfileChoice & {
  id: string;
  statedReasoning?: CustomStatedReasoning;
  state?: "run" | "ok" | "bad";
  reasonsOnItsOwn?: boolean;
};

export function canFindCustomReasoning(
  model: Pick<ReasoningLine, "id" | "statedReasoning">,
  profiles: readonly CustomCapabilityProfile[],
  protocol: CustomApiView["protocol"],
): boolean {
  return (
    (!model.statedReasoning || Boolean(model.statedReasoning.discovered)) &&
    !customExactProfile(profiles, protocol, model.id)
  );
}

export function CustomReasoningPicker({
  name,
  model,
  locked,
  profiles,
  protocol,
  onPick,
}: {
  name: string;
  model: ReasoningLine;
  locked: boolean;
  profiles: readonly CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
  onPick: (choice: ProfileChoice) => void;
}) {
  const canFind = !locked && canFindCustomReasoning(model, profiles, protocol);
  return (
    <label className="fm-custom-field">
      <span className="fm-custom-field-head">
        {m.accountsCustomApiReasoning()}
        <CustomReasoningStatus
          way={model.state === "ok" ? model.statedReasoning?.discovered : undefined}
          reasonsOnItsOwn={model.reasonsOnItsOwn}
          checkedFind={model.state === "ok" && model.reasoningChoice === "find"}
        />
      </span>
      <select
        aria-label={m.accountsCustomApiReasoningFor({ name })}
        disabled={locked}
        value={
          model.reasoningProfile ??
          (model.statedReasoning?.discovered
            ? "saved"
            : canFind && model.reasoningChoice !== "own"
              ? "find"
              : "")
        }
        onChange={(event) => {
          const value = event.currentTarget.value;
          onPick({
            reasoningProfile: value && value !== "find" ? value : undefined,
            reasoningChoice: value === "find" ? "find" : value ? undefined : "own",
          });
        }}
      >
        {model.statedReasoning?.discovered && (
          <option value="saved" disabled>
            {m.accountsCustomApiSavedReasoning()}
          </option>
        )}
        {canFind && <option value="find">{m.accountsCustomApiFindReasoning()}</option>}
        <option value="">
          {model.statedReasoning && !model.statedReasoning.discovered
            ? m.accountsCustomApiFileReasoning()
            : m.accountsCustomApiReasoningOff()}
        </option>
        {profiles
          .filter((profile) => profile.protocol === protocol)
          .map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.label}
            </option>
          ))}
        {model.reasoningProfile &&
          !profiles.some((profile) => profile.id === model.reasoningProfile) && (
            <option value={model.reasoningProfile}>{model.reasoningProfile}</option>
          )}
      </select>
    </label>
  );
}

export function CustomReasoningDetail({ way }: { way?: CustomReasoningWay }) {
  return way ? (
    <details className="fm-custom-hint">
      <summary>{m.accountsCustomApiReasoningDetail()}</summary>
      <span>{customReasoningWayLabel(way)}</span>
    </details>
  ) : null;
}
