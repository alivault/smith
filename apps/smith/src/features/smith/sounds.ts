/**
 * The sounds that tell the user about agents that they do not look at: a turn
 * ended (a subagent has its own, quieter sound), an agent or a job waits for
 * the user, a turn stopped on an error.
 * The most important one is first: of sounds at the same time, only that one
 * plays.
 */
const SOUNDS = ["error", "needs-input", "done", "subagent-done"] as const
export type SmithSound = (typeof SOUNDS)[number]

const soundUrl = (sound: SmithSound) => `/sounds/${sound}.mp3`
const SOUND_GAIN = 0.9
/** Sounds that come within this time are at the same time. */
const SAME_TIME_MS = 150

type AudioContextConstructor = typeof AudioContext

type WindowWithWebkitAudioContext = Window & {
  webkitAudioContext?: AudioContextConstructor
}

let sharedAudioContext: AudioContext | null = null
const buffers = new Map<SmithSound, Promise<AudioBuffer | null>>()

function audioContextConstructor() {
  if (typeof window === "undefined") return null

  const windowWithWebkitAudioContext = window as WindowWithWebkitAudioContext
  return (
    globalThis.AudioContext ??
    windowWithWebkitAudioContext.webkitAudioContext ??
    null
  )
}

function hasTransientUserActivation() {
  if (typeof navigator === "undefined") return false

  const userActivation = navigator.userActivation
  return userActivation ? userActivation.isActive : true
}

/**
 * WebKit (Safari, and every browser on iOS) starts audio only in a user
 * gesture, so the context is made in the first gesture of the page
 * (`primeSounds`). Chrome and Firefox start it after any earlier
 * gesture (sticky activation). In Chrome, making an AudioContext blocks the
 * page for 200 to 300 ms, which made the first click of the page stutter, so
 * there the context waits until a sound plays.
 */
function audioNeedsGesture() {
  if (typeof navigator === "undefined") return true
  const agent = navigator.userAgent
  return /AppleWebKit/.test(agent) && !/(Chrome|Chromium|Edg)\//.test(agent)
}

/** Whether audio can start now (see `audioNeedsGesture`). */
function canStartAudio() {
  if (audioNeedsGesture()) return hasTransientUserActivation()
  const userActivation =
    typeof navigator === "undefined" ? undefined : navigator.userActivation
  return userActivation ? userActivation.hasBeenActive : true
}

function getSharedAudioContext({
  requireUserActivation = false,
}: {
  requireUserActivation?: boolean
} = {}) {
  const AudioContextConstructor = audioContextConstructor()
  if (!AudioContextConstructor) return null

  if (!sharedAudioContext) {
    if (requireUserActivation && !canStartAudio()) return null
    sharedAudioContext = new AudioContextConstructor()
  }

  return sharedAudioContext
}

async function ensureAudioContextRunning(audioContext: AudioContext) {
  if (audioContext.state === "suspended") {
    if (!canStartAudio()) return false

    try {
      await audioContext.resume()
    } catch {
      return false
    }
  }

  return audioContext.state === "running"
}

function loadSound(audioContext: AudioContext, sound: SmithSound) {
  const known = buffers.get(sound)
  if (known) return known
  const buffer = fetch(soundUrl(sound))
    .then((response) => {
      if (!response.ok) throw new Error(`Failed to load ${soundUrl(sound)}`)
      return response.arrayBuffer()
    })
    .then((arrayBuffer) => audioContext.decodeAudioData(arrayBuffer))
    .catch(() => {
      // Try again the next time.
      buffers.delete(sound)
      return null
    })
  buffers.set(sound, buffer)
  return buffer
}

function loadSounds(audioContext: AudioContext) {
  return Promise.all(SOUNDS.map((sound) => loadSound(audioContext, sound)))
}

/** For a sound that did not load. */
function playGeneratedSound(audioContext: AudioContext) {
  const oscillator = audioContext.createOscillator()
  const gainNode = audioContext.createGain()

  oscillator.type = "triangle"
  oscillator.frequency.setValueAtTime(659.25, audioContext.currentTime)
  oscillator.frequency.linearRampToValueAtTime(
    783.99,
    audioContext.currentTime + 0.12
  )

  gainNode.gain.setValueAtTime(0.0001, audioContext.currentTime)
  gainNode.gain.exponentialRampToValueAtTime(
    0.08,
    audioContext.currentTime + 0.02
  )
  gainNode.gain.exponentialRampToValueAtTime(
    0.0001,
    audioContext.currentTime + 0.28
  )

  oscillator.connect(gainNode)
  gainNode.connect(audioContext.destination)

  oscillator.start(audioContext.currentTime)
  oscillator.stop(audioContext.currentTime + 0.3)
}

/**
 * Make the audio context and load the sounds before the first gesture, where
 * audio needs one (see `audioNeedsGesture`). A context made without a
 * gesture starts suspended, and the gesture only resumes it
 * (`primeSounds`). Made in the gesture, the context took the time of
 * the first tap of the page: on an iPhone, the tap's result (for example a
 * jump in the conversation) showed after it.
 */
export function prepareSounds() {
  if (!audioNeedsGesture()) return
  const AudioContextConstructor = audioContextConstructor()
  if (!AudioContextConstructor) return
  sharedAudioContext ??= new AudioContextConstructor()
  void loadSounds(sharedAudioContext)
}

export async function primeSounds() {
  // Without the need of a gesture, a sound loads when it plays.
  if (!audioNeedsGesture()) return true
  const audioContext = getSharedAudioContext({ requireUserActivation: true })
  if (!audioContext) return false

  const running = await ensureAudioContextRunning(audioContext)
  if (!running) return false

  return (await loadSounds(audioContext)).every(Boolean)
}

let waiting: { sounds: Set<SmithSound>; played: Promise<boolean> } | undefined

/**
 * Plays a sound, or a more important one that comes at the same time. Resolves
 * false when the browser does not let the page play it.
 */
export function playSound(sound: SmithSound) {
  if (waiting) {
    waiting.sounds.add(sound)
    return waiting.played
  }
  const sounds = new Set([sound])
  const played = new Promise<void>((resolve) => {
    setTimeout(resolve, SAME_TIME_MS)
  }).then(() => {
    waiting = undefined
    return playNow(SOUNDS.find((other) => sounds.has(other)) ?? sound)
  })
  waiting = { sounds, played }
  return played
}

async function playNow(sound: SmithSound) {
  const audioContext = getSharedAudioContext({ requireUserActivation: true })
  if (!audioContext) return false

  const running = await ensureAudioContextRunning(audioContext)
  if (!running) return false

  const soundBuffer = await loadSound(audioContext, sound)
  if (!soundBuffer) {
    playGeneratedSound(audioContext)
    return true
  }

  const source = audioContext.createBufferSource()
  const gainNode = audioContext.createGain()

  source.buffer = soundBuffer
  gainNode.gain.value = SOUND_GAIN

  source.connect(gainNode)
  gainNode.connect(audioContext.destination)
  source.start()

  return true
}
