// Return offsets relative to the top of the viewport, so reversed scrolling
// in WebKit needs no special math. Find each neighbor without forcing layout
// on every row of a long conversation. Only currently mounted rows count.
export function neighbors(count: number, top: (index: number) => number) {
  const lowerBound = (offset: number) => {
    let lo = 0,
      hi = count
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (top(mid) < offset) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const previous = lowerBound(-1) - 1,
    next = lowerBound(1.01)
  return {
    previous: previous >= 0 ? top(previous) : undefined,
    next: next < count ? top(next) : undefined,
  }
}
