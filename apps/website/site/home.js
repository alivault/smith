import { startField } from "./field.js"

const FIRST_STEP_MS = 500
const STEP_MS = 1300
const COPIED_MS = 1500

const still = matchMedia("(prefers-reduced-motion: reduce)").matches
const intro = document.querySelector(".intro")

startField({
  canvas: document.querySelector(".field"),
  hero: document.querySelector(".hero"),
  text: intro,
})

const bar = document.querySelector(".bar")
new IntersectionObserver(([entry]) => {
  bar.classList.toggle("shown", !entry.isIntersecting)
}).observe(intro)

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

const video = document.querySelector("video")
const dark = matchMedia("(prefers-color-scheme: dark)")
const videoFile = () =>
  `/videos/smith-child-sessions-demo-${dark.matches ? "dark" : "light"}`

video.poster = `${videoFile()}.webp`
dark.addEventListener("change", () => {
  const { currentTime, paused } = video
  video.poster = `${videoFile()}.webp`
  video.src = `${videoFile()}.mp4`
  if (!currentTime) return
  video.addEventListener(
    "loadedmetadata",
    () => {
      video.currentTime = Math.min(currentTime, video.duration)
      if (!paused) video.play().catch(() => {})
    },
    { once: true }
  )
})
