import { PLANETS, moonAt } from "./moon.js"
import { LOOKS, createSky } from "./sky.js"
import { CONSTELLATIONS, placeStar } from "./stars.js"

const LOOK = "aurora"
const GLOW = 0.26
const DRIFT = 0.008

const draw = createSky(document.querySelector("#sky"), {
  ...LOOKS[LOOK],
  glow: GLOW,
})
const lines = document.querySelector("#lines")
let turn = Number(sessionStorage.turn ?? 0)

const moon = moonAt(new Date())
document.querySelector("#planets").innerHTML = [
  `<li><b>Moon</b><span>${moon.light}% lit</span></li>`,
  ...PLANETS.map(
    ({ name, rises }) => `<li><b>${name}</b><span>rises ${rises}</span></li>`
  ),
].join("")

function drawConstellation({ name, stars, lines: pairs }, view) {
  const places = stars.map((star) =>
    placeStar(star, view, innerWidth, innerHeight)
  )
  const middle = places.reduce((sum, { left }) => sum + left, 0) / places.length
  const top = Math.min(...places.map((place) => place.top))
  return [
    ...pairs.map(([from, to]) => {
      const [a, b] = [places[from], places[to]]
      return `<line x1="${a.left}" y1="${a.top}" x2="${b.left}" y2="${b.top}" />`
    }),
    ...places.map(
      ({ left, top, size }) =>
        `<circle cx="${left}" cy="${top}" r="${0.8 + size * 0.55}" />`
    ),
    top > 170 ? `<text x="${middle}" y="${top - 14}">${name}</text>` : "",
  ].join("")
}

addEventListener("pointermove", (event) => {
  if (!event.buttons) return
  turn -= event.movementX / innerHeight
  sessionStorage.turn = turn
})

function frame(now) {
  const view = turn + (now / 1000) * DRIFT
  draw({ time: 40 + now / 1000, turn: view })
  lines.innerHTML = CONSTELLATIONS.map((group) =>
    drawConstellation(group, view)
  ).join("")
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
