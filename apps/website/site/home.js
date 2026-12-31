import { startField } from "./field.js"
import { DUSK, startSky } from "./sky.js"

const FIRST_STEP_MS = 500
const STEP_MS = 1300
const COPIED_MS = 1500
const LOOK_MS = 2800

const still = matchMedia("(prefers-reduced-motion: reduce)").matches
const intro = document.querySelector(".intro")

startField({
  canvas: document.querySelector(".field"),
  hero: document.querySelector(".hero"),
  text: intro,
  end: DUSK,
})

const bar = document.querySelector(".bar")
const installs = new Set([intro])
const installWatch = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries)
    if (isIntersecting) installs.add(target)
    else installs.delete(target)
  bar.classList.toggle("shown", installs.size === 0)
})
installWatch.observe(intro)
installWatch.observe(document.querySelector(".start .command"))

for (const button of document.querySelectorAll("[data-copy]")) {
  let timer = 0
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(button.dataset.copy)
    button.classList.add("copied")
    clearTimeout(timer)
    timer = setTimeout(() => button.classList.remove("copied"), COPIED_MS)
  })
}

function setUpDemo(demo) {
  const lastStep = Number(demo.dataset.steps)
  const parts = [...demo.querySelectorAll("[data-from]")]
  let timer = 0

  function show(step) {
    demo.dataset.step = step
    for (const part of parts) {
      const from = Number(part.dataset.from)
      const to = Number(part.dataset.to ?? Infinity)
      part.classList.toggle("in", step >= from && step < to)
    }
  }

  function playFrom(step) {
    clearTimeout(timer)
    show(step)
    if (step === lastStep) return
    const wait = step === 0 ? FIRST_STEP_MS : STEP_MS
    timer = setTimeout(() => playFrom(step + 1), wait)
  }

  if (still) return show(lastStep)
  show(0)
  new IntersectionObserver(
    ([entry], observer) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      playFrom(0)
    },
    { threshold: 0.55 }
  ).observe(demo)
  demo.closest("article").addEventListener("pointerenter", () => {
    if (Number(demo.dataset.step) === lastStep) playFrom(0)
  })
}

for (const demo of document.querySelectorAll("[data-steps]")) setUpDemo(demo)

const evening = document.querySelector(".evening")
startSky({
  canvas: evening.querySelector(".sky"),
  section: evening,
  still,
})
if (!still) {
  evening.classList.add("moving")
  const arrival = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries)
        if (isIntersecting) target.classList.add("here")
    },
    { rootMargin: "0px 0px -8% 0px" }
  )
  for (const part of evening.querySelectorAll("h2, .moment > *")) {
    part.classList.add("arrives")
    arrival.observe(part)
  }
}

const themes = document.querySelector(".themes")
const swatches = [...themes.querySelectorAll(".swatches button")]
const looks = [...themes.querySelectorAll(".shot img")]
let look = 0
let lookTimer = 0

function showLook(index) {
  look = index
  for (const [at, swatch] of swatches.entries())
    swatch.setAttribute("aria-pressed", at === index)
  for (const [at, image] of looks.entries())
    image.classList.toggle("shown", at === index)
}

const lookWatch = new IntersectionObserver(
  ([entry]) => {
    clearInterval(lookTimer)
    if (entry.isIntersecting)
      lookTimer = setInterval(
        () => showLook((look + 1) % looks.length),
        LOOK_MS
      )
  },
  { threshold: 0.4 }
)
if (!still) lookWatch.observe(themes)
for (const [index, swatch] of swatches.entries())
  swatch.addEventListener("click", () => {
    lookWatch.disconnect()
    clearInterval(lookTimer)
    showLook(index)
  })

const video = document.querySelector(".tour")
const chapters = document.querySelector(".chapters")
const steps = [...chapters.querySelectorAll("li button")]
const play = chapters.querySelector(".play")
const dark = matchMedia("(prefers-color-scheme: dark)")
let times = {}
let shown = 0

const starts = () => times[dark.matches ? "dark" : "light"] ?? []

function followChapter(index) {
  if (index === shown) return
  shown = index
  const list = chapters.querySelector("ol")
  const { offsetLeft, offsetWidth } = steps[index].parentElement
  const left = offsetLeft - (list.clientWidth - offsetWidth) / 2
  list.scrollTo({ left, behavior: still ? "auto" : "smooth" })
}

function showChapter() {
  const now = video.currentTime
  const began = starts()
  const current = began.findLastIndex((start) => start <= now + 0.05)
  for (const [index, step] of steps.entries()) {
    const end = began[index + 1] ?? video.duration
    const part = (now - began[index]) / (end - began[index])
    if (index === current) step.setAttribute("aria-current", "true")
    else step.removeAttribute("aria-current")
    step.style.setProperty("--part", index === current ? part : 0)
  }
  if (current >= 0) followChapter(current)
}

function showPlaying() {
  chapters.classList.toggle("paused", video.paused)
  play.setAttribute(
    "aria-label",
    video.paused ? "Play the tour" : "Pause the tour"
  )
}

const start = () => video.play().catch(() => {})
const toggle = () => (video.paused ? start() : video.pause())

if (still) {
  video.autoplay = false
  video.pause()
}
for (const event of ["play", "pause"])
  video.addEventListener(event, showPlaying)
video.addEventListener("timeupdate", showChapter)
video.addEventListener("click", toggle)
play.addEventListener("click", toggle)
chapters.querySelector(".expand").addEventListener("click", () => {
  if (video.requestFullscreen) video.requestFullscreen()
  else video.webkitEnterFullscreen()
})
for (const [index, step] of steps.entries())
  step.addEventListener("click", () => {
    video.currentTime = starts()[index]
    start()
  })
dark.addEventListener("change", () => {
  const { currentTime, paused } = video
  video.load()
  video.addEventListener(
    "loadedmetadata",
    () => {
      video.currentTime = currentTime
      if (!paused) start()
    },
    { once: true }
  )
})

times = await fetch("/videos/smith-tour.json").then((answer) => answer.json())
chapters.hidden = false
showPlaying()
showChapter()
