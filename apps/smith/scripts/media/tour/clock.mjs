const start = Number(process.env.TOUR_CLOCK_START ?? 0)
const slow = Number(process.env.TOUR_CLOCK_SLOW ?? 1)
const shift = Number(process.env.TOUR_CLOCK_SHIFT ?? 0)

if (start) {
  const RealDate = Date
  const realNow = Date.now.bind(Date)
  const now = () => Math.round(start + shift + (realNow() - start) / slow)
  globalThis.Date = class Date extends RealDate {
    constructor(...args) {
      if (args.length) super(...args)
      else super(now())
    }
    static now() {
      return now()
    }
  }
  const performanceNow = performance.now.bind(performance)
  performance.now = () => performanceNow() / slow
}
