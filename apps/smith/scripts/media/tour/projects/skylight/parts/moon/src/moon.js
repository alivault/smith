const DAY = 86_400_000
const MONTH = 29.530588853
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14)

const NAMES = [
  "New moon",
  "Waxing crescent",
  "First quarter",
  "Waxing gibbous",
  "Full moon",
  "Waning gibbous",
  "Last quarter",
  "Waning crescent",
]

export function moonAt(date) {
  const age = ((date - NEW_MOON) / DAY) % MONTH
  const phase = ((age + MONTH) % MONTH) / MONTH
  return {
    phase,
    name: NAMES[Math.round(phase * 8) % 8],
    light: Math.round(50 - 50 * Math.cos(2 * Math.PI * phase)),
  }
}

export const PLANETS = [
  { name: "Jupiter", rises: "19:42", color: "#ffd9a0" },
  { name: "Saturn", rises: "21:05", color: "#f3e3b3" },
  { name: "Mars", rises: "23:18", color: "#ff9d7a" },
]
