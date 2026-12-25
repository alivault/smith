export function mayBranch(
  owner: boolean,
  ticks: readonly string[] | undefined
) {
  return owner && ["read", "send", "configure"].every((t) => ticks?.includes(t))
}

/** Do not queue stale operations behind a pending change from another device. */
export class Switches {
  readonly #active = new Set<string>()
  async run<T>(
    session: string,
    work: () => Promise<T>,
    busy: () => Error
  ): Promise<T> {
    if (this.#active.has(session)) throw busy()
    this.#active.add(session)
    try {
      return await work()
    } finally {
      this.#active.delete(session)
    }
  }
}

export function matches(
  main: string,
  head: number,
  expected: { main: string; head: number }
) {
  return main === expected.main && head === expected.head
}
