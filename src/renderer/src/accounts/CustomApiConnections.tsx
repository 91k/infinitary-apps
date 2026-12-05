import type { AccountView } from "@shared/accounts";
import { CUSTOM_READS_PICTURES, CUSTOM_TOKEN_FAILURE, type CustomApiView } from "@shared/customApi";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Badge, Button, StatusDot } from "../design";
import { CustomAllowance, CustomReaderTag } from "./CustomAllowance";
import { CustomReasoningStatus } from "./CustomReasoningStatus";
import { CUSTOM_EXCEPTION_WORDS } from "./customApiFailures";
import {
  choicesForUseOn,
  type UseOnOffer,
  UseOnPanel,
  UseOnTag,
  useUseOnProjects,
} from "./UseOnPanel";
import "./customApi.css";
import {
  type CustomApiFileView,
  type CustomHomeConnection,
  customHomeDefinition,
} from "@shared/customApiFile";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { type DeviceSignIns, signInPlace, wordedPlace } from "@shared/signIns";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { useDeviceSignIns } from "../settings/useDeviceSignIns";
import { CustomApiFileRow, FileApproval, FileConnectionRow, FileWarnings } from "./CustomApiFile";
import { type FirstmateModel, FirstmateRadio } from "./CustomApiFirstmate";
import { CustomApiDialog, CustomApiForm } from "./CustomApiForm";
import { CustomCheckedOnHome } from "./CustomCheckedOnHome";
import { type CustomApiClient, deviceCustomClient } from "./customApiClient";

/**
 * What each of the first mate's computer's own connections says now, by its
 * account id there, as a computer that runs work follows it. Read only while
 * `active`, such as while a computer has a connection approved from one of them.
 */
export function useHomeCustomDefinitions(active: boolean): Map<string, CustomHomeConnection> {
  const [definitions, setDefinitions] = useState(new Map<string, CustomHomeConnection>());
  useEffect(() => {
    if (!active) return;
    let live = true;
    const read = () =>
      void Promise.all([
        window.infinitary.accounts.custom.list(),
        window.infinitary.accounts.custom.file().catch(() => undefined),
      ])
        .then(([views, file]) => {
          if (!live) return;
          const next = new Map<string, CustomHomeConnection>();
          for (const view of views) {
            const definition = customHomeDefinition(view, file);
            if (view.accountId && definition) next.set(view.accountId, definition);
          }
          setDefinitions(next);
        })
        .catch(() => {});
    read();
    const timer = setInterval(read, 3000);
    const off = window.infinitary.models.onChanged(read);
    return () => {
      live = false;
      clearInterval(timer);
      off();
    };
  }, [active]);
  return definitions;
}

/**
 * One connection saved on a computer that runs work: status, Edit, Pause or
 * Resume, and Disconnect. No Firstmate choice — that model stays on this Mac.
 */
export function RemoteCustomConnection({
  view,
  account,
  quotaRow,
  homeDefinition,
  replaced = false,
  client,
  place,
  onDisconnect,
  onSetEnabled,
  pauseOff,
  useOn,
}: {
  view: CustomApiView;
  /** Its account on that computer, and that computer's allowance row for it. */
  account?: AccountView;
  quotaRow?: QuotaProviderView;
  /** What the first mate's computer's connection it was approved from says now. */
  homeDefinition?: CustomHomeConnection;
  /** Approved again there as a new connection, the same home connection already runs; this one only waits to be disconnected. */
  replaced?: boolean;
  client: CustomApiClient;
  place: { who: string; on: string };
  onDisconnect: (accountId: string) => void;
  /** Pauses or resumes it, saved on that computer. */
  onSetEnabled: (accountId: string, enabled: boolean) => void;
  /** Why Pause is off while that computer's Infinitary cannot take it yet. */
  pauseOff?: string;
  /** Its Use on as that computer said it, and how to change it (docs/subscriptions-tab.md, "Use on"). */
  useOn?: { current: readonly string[] | undefined; offer: UseOnOffer };
}) {
  const [editing, setEditing] = useState(false);
  const [armed, setArmed] = useState(false);
  const [useOnOpen, setUseOnOpen] = useState(false);
  const home = useFirstMatePlace();
  const accountId = view.accountId ?? "";
  const checked = view.models.length > 0 && view.models.every((model) => model.checked);
  // A change at the home to its address, protocol or headers holds it there until approved again.
  const held = Boolean(view.home && view.home.state !== "current");
  const ready = view.enabled && checked && !held;
  return (
    <section className="fm-custom-conn" data-custom-account={accountId}>
      <div className="fm-custom-conn-head">
        <h3>{view.label}</h3>
        <span className="fm-custom-mono fm-custom-address">{view.baseUrl}</span>
        {view.baseUrl.startsWith("http:") && (
          <span className="fm-custom-tag" data-tone="warn">
            {m.accountsCustomApiUnencrypted()}
          </span>
        )}
        {view.home && (
          <span className="fm-custom-tag" data-custom-home-tag>
            {m.accountsCustomApiHomeTag({ home: home.this })}
          </span>
        )}
        <CustomReaderTag view={view} />
        {useOn && <UseOnTag useOn={useOn.current} projects={useOn.offer.projects} />}
        <span
          className="fm-custom-tag"
          data-tone={view.tokenCommandFailed ? "danger" : ready ? "ok" : "idle"}
        >
          {view.tokenCommandFailed
            ? CUSTOM_TOKEN_FAILURE.status
            : ready
              ? m.accountsCustomApiStatusReady()
              : view.enabled && !held
                ? m.accountsCustomApiStatusNotChecked()
                : checked
                  ? m.accountsCustomApiStatusPaused()
                  : m.accountsCustomApiStatusPausedNotChecked()}
        </span>
        <span className="fm-custom-acts">
          {replaced ? null : view.home?.state === "changed" && homeDefinition ? (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              {m.accountsCustomApiFileApproveAgain()}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              {m.accountsCustomApiEdit()}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            off={Boolean(pauseOff) || (!view.enabled && !checked)}
            note={
              pauseOff ??
              (!view.enabled && !checked ? m.accountsCustomApiResumeNeedsCheck() : undefined)
            }
            onClick={() => onSetEnabled(accountId, !view.enabled)}
          >
            {view.enabled ? m.accountsCustomApiPause() : m.accountsCustomApiResume()}
          </Button>
          {useOn && (
            <Button
              variant="ghost"
              size="sm"
              off={Boolean(useOn.offer.off)}
              note={useOn.offer.off}
              onClick={() => setUseOnOpen(true)}
            >
              {m.settingsSubscriptionsMenuUseOn()}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setArmed(true)}>
            {m.accountsCustomApiDisconnect()}
          </Button>
        </span>
      </div>
      {useOnOpen && useOn && (
        <UseOnPanel
          account={view.label}
          useOn={useOn.current}
          offer={useOn.offer}
          onClose={() => setUseOnOpen(false)}
        />
      )}
      {view.tokenCommandFailed && (
        <p role="alert" className="fm-custom-field-error">
          {CUSTOM_TOKEN_FAILURE.row}
        </p>
      )}
      <CustomAllowance view={view} account={account} row={quotaRow} />
      <div className="fm-custom-lrow fm-custom-lcols" aria-hidden="true">
        <span>{m.accountsCustomApiColumnModel()}</span>
        <span>{m.accountsCustomApiColumnStatus()}</span>
      </div>
      {view.models.map((model) => (
        <div className="fm-custom-lrow" key={model.id} data-custom-model={model.id}>
          <span className="fm-custom-model-cell">
            <span className="fm-custom-mono fm-custom-model-id">{model.id}</span>
            <CustomReasoningStatus
              way={model.checked ? model.statedReasoning?.discovered : undefined}
              unseen={model.statedReasoning?.unseen}
              reasonsOnItsOwn={model.reasonsOnItsOwn}
              checkedFind={model.checked && model.reasoningChoice === "find"}
            />
            {model.checkedOnHome && <CustomCheckedOnHome home={home.this} />}
          </span>
          <span className="fm-custom-status">
            <StatusDot
              tone={model.checked ? (view.enabled && !held ? "ok" : "idle") : "ring"}
              label={
                model.checked
                  ? view.enabled && !held
                    ? m.accountsCustomApiStatusReady()
                    : m.accountsCustomApiStatusChecked()
                  : m.accountsCustomApiStatusNotChecked()
              }
              nativeTitle={false}
            />
            {model.checked
              ? view.enabled && !held
                ? m.accountsCustomApiStatusReady()
                : m.accountsCustomApiStatusChecked()
              : m.accountsCustomApiStatusNotChecked()}
            {model.readsPictures && <Badge tone="accent">{CUSTOM_READS_PICTURES}</Badge>}
          </span>
        </div>
      ))}
      {view.home?.state === "changed" && (
        <p className="fm-custom-lock" data-custom-home-held>
          {replaced
            ? m.accountsCustomApiHomeReplaced({ home: home.this, who: place.who })
            : m.accountsCustomApiHomeChanged({ home: home.this, who: place.who })}
        </p>
      )}
      {view.home?.state === "missing" && (
        <p className="fm-custom-lock" data-custom-home-held>
          {m.accountsCustomApiHomeGone({ home: home.this, who: place.who })}
        </p>
      )}
      <p className="fm-custom-lock">{m.accountsCustomApiCrewUseRemote({ who: place.who })}</p>
      {armed && (
        <div className="fm-custom-disconnect">
          <p>{m.accountsCustomApiDisconnectRemote({ who: place.who, here: HERE.This })}</p>
          <div className="fm-custom-acts">
            <Button variant="secondary" size="sm" onClick={() => onDisconnect(accountId)}>
              {m.accountsCustomApiDisconnect()}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setArmed(false)}>
              {m.accountsCustomApiKeepConnection()}
            </Button>
          </div>
        </div>
      )}
      {editing && (
        <CustomApiDialog
          label={m.accountsCustomApiEditTitle({ name: view.label })}
          onClose={() => setEditing(false)}
        >
          <CustomApiForm
            original={view}
            {...(view.home && homeDefinition
              ? { fromHome: { name: view.home.name, definition: homeDefinition } }
              : {})}
            client={client}
            place={place}
            onClose={() => setEditing(false)}
          />
        </CustomApiDialog>
      )}
    </section>
  );
}

/** The Settings list: one block per connection, one line per model. */
export function CustomApiAccountsSection() {
  const [views, setViews] = useState<CustomApiView[]>([]);
  const [accounts, setAccounts] = useState<Record<string, AccountView>>({});
  // Allowance its reader read, for a connection with one (docs/custom-api.md, "An allowance reader").
  const [snapshot, setSnapshot] = useState<QuotaSnapshotView | null>(null);
  const [useOnOpen, setUseOnOpen] = useState<string>();
  const useOnProjects = useUseOnProjects();
  const [chosen, setChosen] = useState<FirstmateModel>(null);
  // A choice in flight is shown at once; the poll does not put the old one back meanwhile.
  const choosing = useRef(false);
  const [editing, setEditing] = useState<CustomApiView>();
  const [approving, setApproving] = useState<CustomApiView>();
  // One of these connections being used on a computer that runs work.
  const [using, setUsing] = useState<{
    view: CustomApiView;
    definition: CustomHomeConnection;
    device: DeviceSignIns;
  }>();
  const computers = useDeviceSignIns();
  const [file, setFile] = useState<CustomApiFileView>();
  const [armed, setArmed] = useState<string>();
  const [error, setError] = useState("");
  const refresh = useCallback(() => {
    void useShellStore.getState().loadFirstRun();
    void Promise.all([
      window.infinitary.accounts.custom.list(),
      window.infinitary.accounts.list(),
      window.infinitary.settings.getFirstmateModel(),
    ])
      .then(([custom, accounts, selected]) => {
        setViews(custom);
        setAccounts(Object.fromEntries(accounts.map((account) => [account.id, account])));
        if (!choosing.current) setChosen(selected);
      })
      .catch(() => setError(m.accountsCustomApiListFailed()));
    window.infinitary.quota.snapshot().then(setSnapshot, () => {});
    // On its own: a home too old to read a connection file still lists every connection.
    window.infinitary.accounts.custom.file().then(setFile, () => setFile(undefined));
  }, []);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3000);
    // A connection saved from Add appears at once, not at the next poll.
    const off = window.infinitary.models.onChanged(refresh);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [refresh]);
  const failed = (fallback: string) => (caught: unknown) =>
    setError(caught instanceof Error ? caught.message : fallback);
  const fileConnection = (view: CustomApiView) =>
    view.file && file?.connections.find((entry) => entry.name === view.file?.name);
  // The file's connections no saved one follows yet.
  const pending =
    file?.connections.filter(
      (entry) =>
        !views.some((view) => view.file?.name === entry.name && view.file.state !== "missing"),
    ) ?? [];
  return (
    <div className="fm-custom-list" data-custom-api-accounts>
      <CustomApiFileRow
        file={file}
        onChanged={(next) => {
          setFile(next);
          refresh();
        }}
      />
      {views.map((view) => {
        const accountId = view.accountId ?? "";
        const account = accounts[accountId];
        const provider = account?.providerId ?? "";
        const quotaRow = snapshot?.providers.find((row) => row.accountId === accountId);
        const checked = view.models.length > 0 && view.models.every((model) => model.checked);
        // A change in the file to its address, protocol or headers holds it until approved again.
        const held = Boolean(view.file && view.file.state !== "current");
        // Held by the file, it runs nothing, though its checks still stand.
        const running = view.enabled && !held;
        const ready = running && checked;
        const fromFile = fileConnection(view);
        // Approved again as a new connection, the same entry already runs; this one only waits to be disconnected.
        const replaced =
          view.file?.state === "changed" &&
          views.some(
            (other) =>
              other !== view &&
              other.file?.name === view.file?.name &&
              other.file?.state === "current",
          );
        return (
          <section className="fm-custom-conn" data-custom-account={accountId} key={accountId}>
            {view.tokenCommandFailed && (
              <p role="alert" className="fm-custom-field-error">
                {CUSTOM_TOKEN_FAILURE.row}
              </p>
            )}
            <div className="fm-custom-conn-head">
              <h3>{view.label}</h3>
              <span className="fm-custom-mono fm-custom-address">{view.baseUrl}</span>
              {view.baseUrl.startsWith("http:") && (
                <span className="fm-custom-tag" data-tone="warn">
                  {m.accountsCustomApiUnencrypted()}
                </span>
              )}
              {view.tokenCommand && (
                <span className="fm-custom-tag">{m.accountsCustomApiTokenCommand()}</span>
              )}
              <CustomReaderTag view={view} />
              {view.addressException && (
                <span className="fm-custom-tag" data-tone="warn">
                  {CUSTOM_EXCEPTION_WORDS.tag}
                </span>
              )}
              {view.file && (
                <span className="fm-custom-tag" data-custom-file-tag>
                  {m.accountsCustomApiFileTag()}
                </span>
              )}
              <UseOnTag useOn={account?.useOn} projects={useOnProjects} />
              <span
                className="fm-custom-tag"
                data-tone={view.tokenCommandFailed ? "danger" : ready ? "ok" : "idle"}
              >
                {view.tokenCommandFailed
                  ? CUSTOM_TOKEN_FAILURE.status
                  : ready
                    ? m.accountsCustomApiStatusReady()
                    : checked
                      ? m.accountsCustomApiStatusPaused()
                      : m.accountsCustomApiStatusPausedNotChecked()}
              </span>
              <span className="fm-custom-acts">
                {replaced ? null : view.file?.state === "changed" && fromFile?.definition ? (
                  <Button variant="secondary" size="sm" onClick={() => setApproving(view)}>
                    {m.accountsCustomApiFileApproveAgain()}
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => (fromFile?.definition ? setApproving(view) : setEditing(view))}
                  >
                    {m.accountsCustomApiEdit()}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  off={!view.enabled && !checked}
                  note={
                    !view.enabled && !checked ? m.accountsCustomApiResumeNeedsCheck() : undefined
                  }
                  onClick={() =>
                    void window.infinitary.accounts
                      .setEnabled(accountId, !view.enabled)
                      .then(refresh)
                      .catch(failed(m.accountsCustomApiChangeFailed()))
                  }
                >
                  {view.enabled ? m.accountsCustomApiPause() : m.accountsCustomApiResume()}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setUseOnOpen(accountId)}>
                  {m.settingsSubscriptionsMenuUseOn()}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setArmed(accountId)}>
                  {m.accountsCustomApiDisconnect()}
                </Button>
              </span>
            </div>
            <CustomAllowance view={view} account={account} row={quotaRow} />
            {useOnOpen === accountId && (
              <UseOnPanel
                account={view.label}
                useOn={account?.useOn}
                offer={{
                  projects: choicesForUseOn(useOnProjects, account?.useOn),
                  onSave: (projects) =>
                    window.infinitary.accounts.setUseOn(accountId, projects).then(refresh),
                }}
                onClose={() => setUseOnOpen(undefined)}
              />
            )}
            <div className="fm-custom-lrow fm-custom-lcols" aria-hidden="true">
              <span>{m.accountsCustomApiColumnModel()}</span>
              <span>{m.accountsCustomApiColumnStatus()}</span>
              <span>{m.accountsCustomApiColumnFirstmate()}</span>
            </div>
            {view.models.map((model) => {
              const usable = Boolean(provider) && running && model.checked;
              const isChosen = chosen?.provider === provider && chosen.id === model.id;
              return (
                <div className="fm-custom-lrow" key={model.id} data-custom-model={model.id}>
                  <span className="fm-custom-model-cell">
                    <span className="fm-custom-mono fm-custom-model-id">{model.id}</span>
                    <CustomReasoningStatus
                      way={model.checked ? model.statedReasoning?.discovered : undefined}
                      unseen={model.statedReasoning?.unseen}
                      reasonsOnItsOwn={model.reasonsOnItsOwn}
                      checkedFind={model.checked && model.reasoningChoice === "find"}
                    />
                  </span>
                  <span className="fm-custom-status">
                    <StatusDot
                      tone={model.checked ? (running ? "ok" : "idle") : "ring"}
                      label={
                        model.checked
                          ? running
                            ? m.accountsCustomApiStatusReady()
                            : m.accountsCustomApiStatusChecked()
                          : m.accountsCustomApiStatusNotChecked()
                      }
                      nativeTitle={false}
                    />
                    {model.checked
                      ? running
                        ? m.accountsCustomApiStatusReady()
                        : m.accountsCustomApiStatusChecked()
                      : m.accountsCustomApiStatusNotChecked()}
                    {model.readsPictures && <Badge tone="accent">{CUSTOM_READS_PICTURES}</Badge>}
                  </span>
                  <FirstmateRadio
                    model={model.id}
                    chosen={isChosen}
                    off={
                      held
                        ? m.accountsCustomApiFileApproveToUse()
                        : usable
                          ? undefined
                          : model.checked
                            ? m.accountsCustomApiResumeToUse()
                            : m.accountsCustomApiCheckModelFirst()
                    }
                    onChoose={() => {
                      const before = chosen;
                      choosing.current = true;
                      setChosen({ provider, id: model.id });
                      void window.infinitary.settings
                        .setFirstmateModel({ provider, id: model.id })
                        .then(setChosen, (caught: unknown) => {
                          setChosen(before);
                          failed(m.accountsCustomApiChooseFailed())(caught);
                        })
                        .finally(() => {
                          choosing.current = false;
                          refresh();
                        });
                    }}
                  />
                </div>
              );
            })}
            {view.file?.state === "changed" && (
              <p className="fm-custom-lock" data-custom-file-held>
                {replaced ? m.accountsCustomApiFileReplaced() : m.accountsCustomApiFileChanged()}
              </p>
            )}
            {view.file?.state === "missing" && (
              <p className="fm-custom-lock" data-custom-file-held>
                {m.accountsCustomApiFileGone()}
              </p>
            )}
            {fromFile && <FileWarnings connection={fromFile} approved />}
            {(() => {
              const definition = held ? undefined : customHomeDefinition(view, file);
              // Each computer in reach that takes it and does not follow it yet.
              const offered = definition
                ? computers.filter(
                    (device) =>
                      device.customFromHome &&
                      device.reach === "in-reach" &&
                      device.signIns &&
                      !device.signIns.custom?.some(
                        (there) => there.home?.name === accountId && there.home.state !== "missing",
                      ),
                  )
                : [];
              return definition && offered.length > 0 ? (
                <p className="fm-custom-lock fm-custom-acts" data-custom-use-there>
                  {offered.map((device) => (
                    <Button
                      key={device.deviceId}
                      variant="ghost"
                      size="sm"
                      onClick={() => setUsing({ view, definition, device })}
                    >
                      {m.accountsCustomApiUseOn({ on: wordedPlace(signInPlace(device)).where })}
                    </Button>
                  ))}
                </p>
              ) : null;
            })()}
            {held ? null : !checked ? (
              <p className="fm-custom-lock">{m.accountsCustomApiCheckBeforeUse()}</p>
            ) : !view.enabled ? (
              <p className="fm-custom-lock">{m.accountsCustomApiPausedHint()}</p>
            ) : null}
            <p className="fm-custom-lock">{m.accountsCustomApiCrewUse()}</p>
            {armed === accountId && (
              <div className="fm-custom-disconnect">
                <p>{m.accountsCustomApiDisconnectWarning()}</p>
                <div className="fm-custom-acts">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void window.infinitary.accounts
                        .remove(accountId)
                        .then(() => {
                          setArmed(undefined);
                          refresh();
                        })
                        .catch(failed(m.accountsCustomApiDisconnectFailed()))
                    }
                  >
                    {m.accountsCustomApiStopAndDisconnect()}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArmed(undefined)}>
                    {m.accountsCustomApiKeepConnection()}
                  </Button>
                </div>
              </div>
            )}
          </section>
        );
      })}
      {pending.map((connection) => (
        <FileConnectionRow key={connection.name} connection={connection} onSaved={refresh} />
      ))}
      {approving &&
        (() => {
          const connection = fileConnection(approving);
          return connection ? (
            <FileApproval
              connection={connection}
              original={approving}
              onClose={() => {
                setApproving(undefined);
                refresh();
              }}
              onSaved={refresh}
            />
          ) : null;
        })()}
      {using &&
        (() => {
          const place = wordedPlace(signInPlace(using.device));
          const close = () => {
            setUsing(undefined);
            refresh();
          };
          return (
            <CustomApiDialog
              label={m.accountsCustomApiUseTitle({ name: using.definition.label, on: place.where })}
              onClose={close}
            >
              <CustomApiForm
                fromHome={{ name: using.view.accountId ?? "", definition: using.definition }}
                client={deviceCustomClient(using.device.deviceId)}
                place={{ who: place.who, on: place.where }}
                onClose={close}
              />
            </CustomApiDialog>
          );
        })()}
      {editing && (
        <CustomApiDialog
          label={m.accountsCustomApiEditTitle({ name: editing.label })}
          onClose={() => {
            setEditing(undefined);
            refresh();
          }}
        >
          <CustomApiForm
            original={editing}
            onClose={() => {
              setEditing(undefined);
              refresh();
            }}
            onSaved={refresh}
          />
        </CustomApiDialog>
      )}
      {error && (
        <p role="alert" className="fm-custom-field-error">
          {error}
        </p>
      )}
    </div>
  );
}
