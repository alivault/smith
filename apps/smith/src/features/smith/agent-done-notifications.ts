export type DesktopNotificationPermission =
  | NotificationPermission
  | "unsupported"

const AGENT_DONE_NOTIFICATION_DURATION_MS = 4_000
const AGENT_DONE_SOUND_URL = "/sounds/agent-done.mp3"
const AGENT_DONE_SOUND_GAIN = 0.85

type AudioContextConstructor = typeof AudioContext

type WindowWithWebkitAudioContext = Window & {
  webkitAudioContext?: AudioContextConstructor
}

let sharedAudioContext: AudioContext | null = null
let agentDoneSoundBuffer: AudioBuffer | null = null
let agentDoneSoundBufferPromise: Promise<AudioBuffer | null> | null = null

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
 * (`primeAgentDoneSound`). Chrome and Firefox start it after any earlier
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

async function loadAgentDoneSound(audioContext: AudioContext) {
  if (agentDoneSoundBuffer) return agentDoneSoundBuffer

  agentDoneSoundBufferPromise ??= fetch(AGENT_DONE_SOUND_URL)
    .then((response) => {
      if (!response.ok) {
        throw new Error(`Failed to load ${AGENT_DONE_SOUND_URL}`)
      }

      return response.arrayBuffer()
    })
    .then((arrayBuffer) => audioContext.decodeAudioData(arrayBuffer))
    .then((buffer) => {
      agentDoneSoundBuffer = buffer
      return buffer
    })
    .catch(() => {
      agentDoneSoundBufferPromise = null
      return null
    })

  return agentDoneSoundBufferPromise
}

function playGeneratedAgentDoneSound(audioContext: AudioContext) {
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
 * Make the audio context and load the sound before the first gesture, where
 * audio needs one (see `audioNeedsGesture`). A context made without a
 * gesture starts suspended, and the gesture only resumes it
 * (`primeAgentDoneSound`). Made in the gesture, the context took the time of
 * the first tap of the page: on an iPhone, the tap's result (for example a
 * jump in the conversation) showed after it.
 */
export function prepareAgentDoneSound() {
  if (!audioNeedsGesture()) return
  const AudioContextConstructor = audioContextConstructor()
  if (!AudioContextConstructor) return
  sharedAudioContext ??= new AudioContextConstructor()
  void loadAgentDoneSound(sharedAudioContext)
}

export async function primeAgentDoneSound() {
  // Without the need of a gesture, the sound loads when it plays.
  if (!audioNeedsGesture()) return true
  const audioContext = getSharedAudioContext({ requireUserActivation: true })
  if (!audioContext) return false

  const running = await ensureAudioContextRunning(audioContext)
  if (!running) return false

  const soundBuffer = await loadAgentDoneSound(audioContext)
  return Boolean(soundBuffer)
}

export async function playAgentDoneSound() {
  const audioContext = getSharedAudioContext({ requireUserActivation: true })
  if (!audioContext) return false

  const running = await ensureAudioContextRunning(audioContext)
  if (!running) return false

  const soundBuffer = await loadAgentDoneSound(audioContext)
  if (!soundBuffer) {
    playGeneratedAgentDoneSound(audioContext)
    return true
  }

  const source = audioContext.createBufferSource()
  const gainNode = audioContext.createGain()

  source.buffer = soundBuffer
  gainNode.gain.value = AGENT_DONE_SOUND_GAIN

  source.connect(gainNode)
  gainNode.connect(audioContext.destination)
  source.start()

  return true
}

export function getDesktopNotificationPermission(): DesktopNotificationPermission {
  if (typeof Notification === "undefined") {
    return "unsupported"
  }

  return Notification.permission
}

export async function requestDesktopNotificationPermission() {
  if (typeof Notification === "undefined") {
    return "unsupported" as const
  }

  const result = Notification.requestPermission()
  return typeof result === "string" ? result : await result
}

export function showAgentDoneDesktopNotification({
  title,
  body,
  tag,
}: {
  title: string
  body?: string
  tag?: string
}) {
  if (typeof Notification === "undefined") {
    return false
  }

  if (Notification.permission !== "granted") {
    return false
  }

  try {
    const notification = new Notification(title, {
      body,
      tag,
      silent: true,
    })

    window.setTimeout(() => {
      notification.close()
    }, AGENT_DONE_NOTIFICATION_DURATION_MS)

    return true
  } catch {
    return false
  }
}
