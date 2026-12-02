/**
 * Which uses have their approval card up, and by which card id. A use's card
 * is named by its own request, unless it took over the card of an earlier ask
 * of the same task for the same secrets, which revised that card in place
 * (docs/secrets.md, "A waiting ask").
 */
export class UseCards {
  private readonly up = new Set<string>();
  private readonly took = new Map<string, string>();

  card(request: string): string {
    return this.took.get(request) ?? `card-secrets-use-${request}`;
  }

  has(request: string): boolean {
    return this.up.has(request);
  }

  /** The use's card is up, in place of `revises`'s when it names one; answers its id. */
  shown(request: string, revises?: string): string {
    if (revises) this.took.set(request, this.card(revises));
    this.up.add(request);
    return this.card(request);
  }

  /** The use ended: its card to withdraw, or undefined while a later ask shows it. */
  ended(request: string): string | undefined {
    const card = this.card(request);
    this.took.delete(request);
    this.up.delete(request);
    return [...this.up].some((other) => this.card(other) === card) ? undefined : card;
  }

  /**
   * The use whose card a new ask revises in place (INF-7339's plan, piece 4):
   * another use whose card is up, still waiting, asked by the same task for
   * exactly the same secrets.
   */
  revisable(
    request: string,
    task: string,
    facts: {
      requester: (request: string) => string | undefined;
      waiting: (request: string) => boolean;
      secrets: (request: string) => readonly string[];
    },
  ): string | undefined {
    const sorted = (one: string) => [...facts.secrets(one)].sort();
    const refs = sorted(request);
    if (refs.length === 0) return undefined;
    return [...this.up].find((other) => {
      if (other === request || facts.requester(other) !== task || !facts.waiting(other))
        return false;
      const theirs = sorted(other);
      return theirs.length === refs.length && theirs.every((ref, i) => ref === refs[i]);
    });
  }
}
