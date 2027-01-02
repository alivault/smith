export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown }

export function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error })
  )
}

export function settleSync<T>(body: () => T): Settled<T> {
  try {
    return { ok: true, value: body() }
  } catch (error) {
    return { ok: false, error }
  }
}
