import { MessageCircleQuestionIcon } from "lucide-react"

import { playAgentDoneSound } from "@/features/smith/agent-done-notifications"
import {
  isPageInFront,
  isSmithInFront,
  showDesktopNotice,
} from "@/features/smith/desktop-notice"
import type { InboxSource } from "@/features/smith/inbox-model"
import {
  NO_ASKING_AGENTS,
  nextAskingAgents,
  type AskingAgent,
} from "@/features/smith/question-notices-model"
import {
  readStoredAgentDoneDesktopNotificationsEnabled,
  readStoredAgentDoneSoundEnabled,
} from "@/lib/smith"
import {
  LOCAL_MACHINE_ID,
  machinePageUrl,
  openAgent,
} from "@/lib/smith/machine"
import { toast } from "@/lib/smith/toast"

/**
 * Tells the user that an agent asks a question, on all machines: a toast, a
 * sound, and a desktop notification while Smith is in the background. The
 * hub sends no push while the user is at the computer, so the page must say
 * it. The agents come from the feed of the inbox (`inbox-feed.tsx`), so
 * there is one copy for the window.
 */
let asking = NO_ASKING_AGENTS

const QUESTION_TOAST_MS = 10_000

/**
 * The amber of the question marks in the sidebar, in each theme: the
 * `--warning` color of some code themes is white, blue or brown.
 */
const QUESTION_TOAST_CLASS =
  "[--info-bg:color-mix(in_oklab,var(--color-amber-500)_14%,var(--popover))] [--info-border:color-mix(in_oklab,var(--color-amber-500)_35%,var(--border))] [--info-text:var(--color-amber-700)] dark:[--info-text:var(--color-amber-300)]"

export function announceQuestions(sources: ReadonlyArray<InboxSource>) {
  const { next, started, seen } = nextAskingAgents(asking, sources)
  asking = next
  for (const id of seen) toast.dismiss(toastId(id))
  const inFront = isPageInFront()
  // The user looks at the agent: its question card is the notice.
  const news = started.filter((agent) => !agent.shown || !inFront)
  for (const agent of news) {
    if (!agent.shown) showQuestionToast(agent)
    if (!inFront && readStoredAgentDoneDesktopNotificationsEnabled())
      void showDesktopNotice({
        title: noticeTitle(agent),
        body: agent.text,
        // The tag of the hub's push, so a push replaces this notice.
        tag: isLocal(agent)
          ? `ask-${agent.agentId}`
          : `ask-${agent.machineId}-${agent.agentId}`,
        url: machinePageUrl(agent.machineId, agent.agentId),
        onClick: () => open(agent),
      })
  }
  if (news.length > 0) void playSound(inFront)
}

async function playSound(inFront: boolean) {
  if (!readStoredAgentDoneSoundEnabled()) return
  // Another page of Smith is in front: it plays the sound.
  if (!inFront && (await isSmithInFront())) return
  await playAgentDoneSound()
}

function open({ machineId, agentId }: AskingAgent) {
  openAgent({ machineId, agentId })
}

function isLocal(agent: AskingAgent) {
  return agent.machineId === LOCAL_MACHINE_ID
}

function toastId(id: string) {
  return `question:${id}`
}

function noticeTitle(agent: AskingAgent) {
  // Without a text, a job or an older server says only that it waits.
  return agent.text ? `Question: ${agent.title}` : `Needs you: ${agent.title}`
}

function showQuestionToast(agent: AskingAgent) {
  const id = toastId(agent.id)
  toast.info(noticeTitle(agent), {
    id,
    className: QUESTION_TOAST_CLASS,
    icon: <MessageCircleQuestionIcon className="size-4" />,
    description: agent.text || undefined,
    duration: QUESTION_TOAST_MS,
    action: { label: "Open", onClick: () => open(agent) },
  })
}
