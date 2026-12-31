const BATCH_MS = 150

export function createBatch<T>(
  apply: (items: Array<T>) => void,
  waitMs = BATCH_MS
) {
  let items: Array<T> = []
  let lastApplied = -Infinity
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (items.length === 0) return
    const batch = items
    items = []
    apply(batch)
    lastApplied = performance.now()
  }

  return {
    flush,
    add(item: T) {
      items.push(item)
      if (timer !== undefined) return
      const wait = lastApplied + waitMs - performance.now()
      if (wait <= 0) flush()
      else timer = setTimeout(flush, wait)
    },
  }
}
