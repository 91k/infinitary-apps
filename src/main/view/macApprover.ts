import { createPrivateKey, randomUUID, sign } from "node:crypto";
import type { CoreInvokeChannel } from "@shared/ipc";
import type { SecretBringAnswer, SecretBringInput } from "@shared/secretBring";
import {
  pairedCopyAnswerSchema,
  SECRET_COPY_WORDS,
  SECRET_MAC_WORDS,
  type SecretAction,
  type SecretApprovals,
  type SecretDecision,
  type SecretsView,
  secretUseAnswerOf,
} from "@shared/secrets";
import { escapeCardText } from "../../core/orchestrator/cardText";
import { secretAllowLinesHidden } from "../../core/secrets/approvalCard";
import {
  approvalCode,
  type DecisionFields,
  decisionMessage,
  type FreshAuthentication,
} from "../../core/secrets/approvals";
import { type ApproverKey, makeApproverKey, readApproverKey } from "../../core/secrets/approverKey";
import type { SecretCustody } from "../../core/secrets/custody";

/** What this Mac approves with (`nativeApprover`): none on a run that keeps no Secrets. */
export type MacApproverHost = {
  /** This Mac's own custody for its key, under a name of its own (`SECRET_APPROVER_NAMES`). */
  custody: SecretCustody;
  /** Touch ID or this Mac's password, asked before each signature. */
  authentication: FreshAuthentication;
  touchId?: FreshAuthentication;
};

export type MacApproverOptions = {
  /** Made on first use; undefined where this Mac cannot approve. */
  host: () => MacApproverHost | undefined;
  /** This Mac's own name, as it joined the home and as the home's enrollment card shows it. */
  label: () => string | Promise<string>;
  /** The other Mac's name, for the words this Mac says. */
  home: () => string;
  invoke: (channel: CoreInvokeChannel, args: unknown[]) => Promise<unknown>;
  /** Whether this Mac approves, or which waiting brings hand kept keys, changed, so the window's cards are shown again. */
  changed?: () => void;
};

type ShownCard = { id?: unknown; body?: unknown; actions?: unknown };
type ShownAction = { id?: unknown; default?: unknown; variant?: unknown };

const USE_CARD = "card-secrets-use-";
const ENROLL_CARD = "card-secrets-enroll-";

/**
 * A Mac that approves Secrets uses for the first mate's computer, as a phone
 * does (docs/secrets.md, "Remote decisions"). Its P-256 key is made and kept
 * here, in this Mac's own custody; the home learns only its public half,
 * once the captain compares the code on both screens and confirms it on the
 * home. Each Allow on a use card in this Mac's window asks for this Mac's
 * Touch ID or password, then signs that one use's challenge. A Deny needs no
 * key; a saved decision is the home's to make.
 */
export class MacApprover {
  private held: ApproverKey | null | undefined;
  private reading: Promise<void> | null = null;
  private native: MacApproverHost | null | undefined;
  /** Whether the home holds this Mac's key now, as its last read answered. */
  private approves = false;
  /** The cards of the home's waiting brings that hand kept keys to their program, as its last read answered. */
  private keyCards = new Set<string>();

  constructor(private readonly options: MacApproverOptions) {}

  private approver(): MacApproverHost | undefined {
    if (this.native === undefined) this.native = this.options.host() ?? null;
    return this.native ?? undefined;
  }

  /**
   * Read this Mac's standing on the home and offer its key once the captain
   * asked for it, and read which waiting brings hand kept keys to their
   * program, in a window with no approver too.
   */
  refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async read(): Promise<void> {
    try {
      if (!this.approver()) {
        // No approver here, but a key bring's card still says where to approve it.
        this.bringing(
          (await this.options.invoke("inf:secrets:approvals", [
            { device: "unenrolled" },
          ])) as SecretApprovals,
        );
        return;
      }
      const existing = await this.key(false);
      const device = existing?.device ?? randomUUID();
      const approvals = (await this.options.invoke("inf:secrets:approvals", [
        { device },
      ])) as SecretApprovals;
      this.bringing(approvals);
      this.standing(!!existing && approvals.device?.key === existing.publicKey);
      if (!approvals.asked || approvals.offered) return;
      if (approvals.device && approvals.device.key === existing?.publicKey) return;
      const held = existing ?? (await this.key(true));
      if (!held) return;
      const label = (await this.options.label()).slice(0, 64);
      await this.options.invoke("inf:secrets:enroll", [
        { device: held.device, label, key: held.publicKey },
      ]);
    } catch {
      // Out of reach or no custody: the next push asks again.
    }
  }

  private bringing(approvals: SecretApprovals): void {
    const cards = new Set((approvals.brings ?? []).map((bring) => bring.card));
    if (cards.size === this.keyCards.size && [...cards].every((card) => this.keyCards.has(card)))
      return;
    this.keyCards = cards;
    this.options.changed?.();
  }

  private standing(approves: boolean): void {
    if (approves === this.approves) return;
    this.approves = approves;
    this.options.changed?.();
  }

  /**
   * The home's own cards as this Mac's window shows them, as a phone shows
   * them: a use card offers Only this time and Not now while this Mac
   * approves, and only Not now with where to set it up while it does not,
   * or where to answer where no approver can exist here;
   * a lasting allowance stays the home's. A bring that hands kept keys to its
   * program says, while this Mac does not approve, where to set it up or
   * where to answer. Its enrollment card for this Mac carries the code this
   * Mac computes from its own key.
   */
  shown(cards: unknown): unknown {
    if (!Array.isArray(cards)) return cards;
    const held = this.held;
    return cards.map((card: unknown) => {
      if (!card || typeof card !== "object") return card;
      const shown = card as ShownCard;
      if (typeof shown.id !== "string" || typeof shown.body !== "string") return card;
      if (held && shown.id === `${ENROLL_CARD}${held.device}`)
        return {
          ...shown,
          body: `${shown.body}<p>${SECRET_MAC_WORDS.code(approvalCode(held.publicKey))}</p>`,
        };
      // A key bring's Bring signs here as Only this time does, so while this Mac does not approve its card says where to.
      if (this.keyCards.has(shown.id))
        return this.approves
          ? card
          : {
              ...shown,
              body: `${shown.body}<p>${escapeCardText(this.notApproving(this.options.home()))}</p>`,
            };
      if (!shown.id.startsWith(USE_CARD) || !Array.isArray(shown.actions)) return card;
      const offered = (shown.actions as ShownAction[]).filter((action) => {
        const answer = typeof action.id === "string" ? secretUseAnswerOf(action.id) : undefined;
        return answer === "deny" || (answer === "allow-once" && this.approves);
      });
      return {
        ...shown,
        body: `${shown.body}${this.noteUnderUse()}`,
        actions: offered.map((action, i) =>
          i === 0
            ? { ...action, default: true, variant: "primary" }
            : { ...action, default: false, variant: "ghost" },
        ),
      };
    });
  }

  /**
   * What this window adds under a use card: the card's lines for allows it
   * does not offer are left out, and one line in the card's own fine print
   * says where the rest is answered - a lasting allowance on the home while
   * this Mac approves, and otherwise where to set it up or where to answer.
   */
  private noteUnderUse(): string {
    const home = this.options.home();
    const hidden = secretAllowLinesHidden(this.approves ? "once" : "none");
    const words = this.approves ? SECRET_MAC_WORDS.saveOnHome(home) : this.notApproving(home);
    return `<style>${hidden} .secret-request-window { max-width:44rem; }</style><p class="inf-muted secret-request-window">${escapeCardText(words)}</p>`;
  }

  /** Why this window offers no Allow: where to set it up, or, with no approver here at all, where to answer. */
  private notApproving(home: string): string {
    return this.approver() ? SECRET_MAC_WORDS.notSetUp(home) : SECRET_MAC_WORDS.cannotApprove(home);
  }

  /**
   * A press on a use card's Allow, answered here with this Mac's signature;
   * undefined for every other press, which goes to the home as it is.
   */
  async act(card: string, action: string): Promise<{ refusal?: string } | undefined> {
    if (!card.startsWith(USE_CARD)) return undefined;
    const answer = secretUseAnswerOf(action);
    if (!answer || answer === "deny") return undefined;
    const home = this.options.home();
    if (answer !== "allow-once") return { refusal: SECRET_MAC_WORDS.saveOnHome(home) };
    if (!this.approver()) return { refusal: SECRET_MAC_WORDS.cannotApprove(home) };
    const held = await this.key(false).catch(() => undefined);
    if (!held) return { refusal: SECRET_MAC_WORDS.notSetUp(home) };
    const approvals = (await this.options.invoke("inf:secrets:approvals", [
      { device: held.device },
    ])) as SecretApprovals;
    if (!approvals.device || approvals.device.key !== held.publicKey || !approvals.home)
      return { refusal: SECRET_MAC_WORDS.notSetUp(home) };
    // A card a later ask revised in place names that ask's use, never the card's first.
    const waiting =
      approvals.waiting.find((use) => use.card === card) ??
      approvals.waiting.find((use) => use.request === card.slice(USE_CARD.length));
    if (!waiting?.nonce) return { refusal: SECRET_MAC_WORDS.gone };
    const request = waiting.request;
    let confirmed = false;
    try {
      confirmed =
        (await this.approver()?.authentication.confirm(SECRET_MAC_WORDS.confirm(home))) === true;
    } catch {
      // A failed or cancelled confirmation allows nothing.
    }
    if (!confirmed) return { refusal: SECRET_MAC_WORDS.notConfirmed };
    const signature = this.sign(held, {
      home: approvals.home,
      generation: approvals.device.generation,
      request,
      digest: waiting.digest,
      nonce: waiting.nonce,
      expires: waiting.expires,
    });
    const decision = (await this.options.invoke("inf:secrets:decide", [
      {
        kind: "allow",
        request,
        device: held.device,
        generation: approvals.device.generation,
        nonce: waiting.nonce,
        signature,
      },
    ])) as SecretDecision;
    return decision.state === "waiting" || decision.state === "unavailable"
      ? { refusal: SECRET_MAC_WORDS.refused(home) }
      : {};
  }

  /**
   * Bring into Secrets in this Mac's window. A bring that hands kept keys to
   * its program (the home's `brings`) goes with this Mac's signed Allow,
   * after this Mac's own Touch ID or password, so the home asks nothing of
   * its own; `answer` is what the window hears instead when this Mac cannot
   * sign. Every other bring goes to the home as it is.
   */
  async bring(
    input: SecretBringInput,
  ): Promise<{ input: SecretBringInput } | { answer: SecretBringAnswer }> {
    const home = this.options.home();
    const refused = (words: string) => ({ answer: { brought: false, words } });
    const held = this.approver() ? await this.key(false).catch(() => undefined) : undefined;
    const approvals = (await this.options.invoke("inf:secrets:approvals", [
      { device: held?.device ?? "unenrolled" },
    ])) as SecretApprovals;
    const waiting = approvals.brings?.find((bring) => bring.pass === input.pass);
    if (!waiting) return { input };
    if (!this.approver()) return refused(SECRET_MAC_WORDS.cannotApprove(home));
    if (
      !held ||
      !approvals.device ||
      approvals.device.key !== held.publicKey ||
      !approvals.home ||
      !waiting.nonce
    )
      return refused(SECRET_MAC_WORDS.notSetUp(home));
    let confirmed = false;
    try {
      confirmed =
        (await this.approver()?.authentication.confirm(SECRET_MAC_WORDS.confirmBring(home))) ===
        true;
    } catch {
      // A failed or cancelled confirmation gives no key to the program.
    }
    if (!confirmed) return refused(SECRET_MAC_WORDS.notConfirmed);
    const signature = this.sign(held, {
      home: approvals.home,
      generation: approvals.device.generation,
      request: waiting.request,
      digest: waiting.digest,
      nonce: waiting.nonce,
      expires: waiting.expires,
    });
    return {
      input: {
        pass: input.pass,
        picked: input.picked,
        decision: {
          device: held.device,
          generation: approvals.device.generation,
          nonce: waiting.nonce,
          signature,
        },
      },
    };
  }

  async canSignRemoval(view: SecretsView, paired: string): Promise<boolean> {
    const native = this.approver();
    if (!native || view.availability !== "available") return false;
    const held = await this.key(false).catch(() => undefined);
    if (
      !held ||
      !view.devices.some(({ device, paired: from }) => device === held.device && from === paired)
    )
      return false;
    return this.approves && (await native.authentication.available().catch(() => false));
  }

  async answerRemoval(
    input: Extract<SecretAction, { kind: "answer" }>,
  ): Promise<SecretsView | undefined> {
    const view = (await this.options.invoke("inf:secrets:view", [])) as SecretsView;
    const question = view.question;
    if (!question?.removal || question.confirm.pass !== input.pass) return undefined;
    const native = this.approver();
    const held = native ? await this.key(false).catch(() => undefined) : undefined;
    const device = view.devices.find(({ device }) => device === held?.device);
    const { home, digest, nonce, expires, request } = question.removal;
    if (!held || !native || !device || view.home !== home)
      return { ...view, message: this.notApproving(this.options.home()) };
    const reason =
      question.about.kind === "rule"
        ? [question.title, question.lines[0]].filter(Boolean).join("\n")
        : question.title;
    const confirmed = await native.authentication.confirm(reason).catch(() => false);
    // An unsigned answer closes this removal question without saving. The home
    // owns the resulting status so a simultaneous refresh cannot erase it.
    if (!confirmed) return undefined;
    const fields = { home, digest, nonce, expires, request, generation: device.generation };
    return (await this.options.invoke("inf:secrets:action", [
      {
        kind: "answer",
        pass: input.pass,
        proof: {
          kind: "remote",
          device: held.device,
          generation: device.generation,
          nonce,
          signature: this.sign(held, fields),
        },
      },
    ])) as SecretsView;
  }

  async canCopy(view: SecretsView, paired: string): Promise<boolean> {
    const touchId = this.approver()?.touchId;
    if (!touchId || view.availability !== "available" || !this.approves) return false;
    const held = await this.key(false).catch(() => undefined);
    return (
      !!held &&
      view.devices.some(({ device, paired: from }) => device === held.device && from === paired) &&
      (await touchId.available().catch(() => false))
    );
  }

  async copy(
    input: Extract<SecretAction, { kind: "copy" }>,
    view: SecretsView,
    paired: string,
    write: (value: Buffer) => Promise<string | null>,
  ): Promise<string | null> {
    const touchId = this.approver()?.touchId;
    const held = await this.key(false).catch(() => undefined);
    const device = view.devices.find(
      ({ device, paired: from }) => device === held?.device && from === paired,
    );
    if (!held || !device || !touchId) return SECRET_COPY_WORDS.unavailable;
    const { ref, version, revision } = input;
    const row = { ref, version, revision };
    const ask = async (proof?: {
      kind: "remote";
      device: string;
      generation: number;
      nonce: string;
      signature: string;
    }) =>
      pairedCopyAnswerSchema.parse(
        await this.options.invoke("inf:secrets:paired-copy", [{ ...row, ...(proof && { proof }) }]),
      );
    const challenge = await ask();
    if (challenge.state !== "confirm")
      return challenge.state === "copied"
        ? SECRET_COPY_WORDS.unavailable
        : SECRET_COPY_WORDS[challenge.state];
    if (challenge.home !== view.home || challenge.expires <= Date.now())
      return SECRET_COPY_WORDS.changed;
    const confirmed = await touchId
      .confirm(SECRET_COPY_WORDS.reason(challenge.label))
      .catch(() => false);
    if (!confirmed) return SECRET_COPY_WORDS.refused;
    if (challenge.expires <= Date.now()) return SECRET_COPY_WORDS.changed;
    const { home, request, digest, nonce, expires } = challenge;
    const { generation } = device;
    const answer = await ask({
      kind: "remote",
      device: held.device,
      generation,
      nonce,
      signature: this.sign(held, { home, request, digest, nonce, expires, generation }),
    });
    if (answer.state !== "copied")
      return answer.state === "confirm"
        ? SECRET_COPY_WORDS.unavailable
        : SECRET_COPY_WORDS[answer.state];
    const value = Buffer.from(answer.value, "base64");
    try {
      return await write(value);
    } finally {
      value.fill(0);
    }
  }

  /** This Mac's signature over one decision: ECDSA P-256, DER, base64, as the home verifies it. */
  private sign(held: ApproverKey, fields: Omit<DecisionFields, "device">): string {
    return sign("sha256", Buffer.from(decisionMessage({ ...fields, device: held.device })), {
      key: createPrivateKey({
        key: Buffer.from(held.privateKey, "base64"),
        format: "der",
        type: "pkcs8",
      }),
      dsaEncoding: "der",
    }).toString("base64");
  }

  /** This Mac's key: read once from its custody, made and kept there when `create` asks. */
  private async key(create: boolean): Promise<ApproverKey | undefined> {
    const custody = this.approver()?.custody;
    if (!custody) return undefined;
    if (this.held === undefined) {
      const read = await readApproverKey(custody);
      if (read === undefined) return undefined;
      this.held = read;
    }
    if (this.held || !create) return this.held ?? undefined;
    const made = await makeApproverKey(custody);
    if (made) this.held = made;
    return made;
  }
}
