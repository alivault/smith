// A short chime when an agent finishes. Made here, so there is no file to load.
let context: AudioContext | undefined

/** Safari only starts sound in a tap or key press, so prepare it in the first. */
const needsGesture = () =>
  /AppleWebKit/.test(navigator.userAgent) &&
  !/(Chrome|Chromium|Edg)\//.test(navigator.userAgent)

async function ready() {
  if (!context) {
    // Before any use of the page a browser refuses sound, and says so loudly.
    if (navigator.userActivation?.hasBeenActive === false) return
    context = new AudioContext()
  }
  if (context.state === "suspended") await context.resume().catch(() => {})
  return context.state === "running" ? context : undefined
}

/** Two soft notes, a fifth apart. Whether it could play. */
export async function chime() {
  if (typeof AudioContext === "undefined") return false
  const audio = await ready()
  if (!audio) return false
  const start = audio.currentTime + 0.02
  for (const [note, after] of [
    [587.33, 0],
    [880, 0.11],
  ] as const) {
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.type = "sine"
    tone.frequency.value = note
    volume.gain.setValueAtTime(0.0001, start + after)
    volume.gain.exponentialRampToValueAtTime(0.14, start + after + 0.015)
    volume.gain.exponentialRampToValueAtTime(0.0001, start + after + 0.55)
    tone.connect(volume).connect(audio.destination)
    tone.start(start + after)
    tone.stop(start + after + 0.6)
  }
  return true
}

/** Once for all of Smith's tabs in this browser. */
export async function chimeOnce() {
  const { locks } = navigator
  if (!locks) return void (await chime())
  await locks.request(
    "smith-done-sound",
    { ifAvailable: true },
    async (lock) => {
      if (!lock || !(await chime())) return
      await new Promise((done) => setTimeout(done, 1500))
    }
  )
}

/** Keeps sound possible while it is on. Answers the end. */
export function prepareSound() {
  if (!needsGesture() || typeof AudioContext === "undefined") return () => {}
  const types = ["pointerdown", "keydown"] as const
  const first = () => {
    void ready()
    end()
  }
  const end = () => {
    for (const type of types) window.removeEventListener(type, first, true)
  }
  for (const type of types)
    window.addEventListener(type, first, { capture: true, passive: true })
  return end
}
