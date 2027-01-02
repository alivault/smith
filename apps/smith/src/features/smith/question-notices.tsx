import { MessageCircleQuestionIcon } from "lucide-react"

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
import { playSound } from "@/features/smith/sounds"
import {
  LOCAL_MACHINE_ID,
  machinePageUrl,
  openAgent,
} from "@/lib/smith/machine"
import { questionNotice } from "@/lib/smith/notice-text"
import { toast } from "@/lib/smith/toast"

let asking = NO_ASKING_AGENTS

const QUESTION_TOAST_MS = 10_000

const QUESTION_TOAST_CLASS =
  "[--info-bg:color-mix(in_oklab,var(--color-amber-500)_14%,var(--popover))] [--info-border:color-mix(in_oklab,var(--color-amber-500)_35%,var(--border))] [--info-text:var(--color-amber-700)] dark:[--info-text:var(--color-amber-300)]"

export function announceQuestions(sources: ReadonlyArray<InboxSource>) {
  const { next, started, seen } = nextAskingAgents(asking, sources)
  asking = next
  for (const id of seen) toast.dismiss(toastId(id))
  const inFront = isPageInFront()
  const news = started.filter((agent) => !agent.shown || !inFront)
  for (const agent of news) {
    if (!agent.shown) showQuestionToast(agent)
    if (!inFront && readStoredAgentDoneDesktopNotificationsEnabled())
      void showDesktopNotice({
        ...questionNotice({ title: agent.title, question: agent.text }),
        tag: isLocal(agent)
          ? `ask-${agent.agentId}`
          : `ask-${agent.machineId}-${agent.agentId}`,
        url: machinePageUrl(agent.machineId, agent.agentId),
        topic: "question",
        onClick: () => open(agent),
      })
  }
  if (news.length > 0) void playQuestionSound(inFront)
}

async function playQuestionSound(inFront: boolean) {
  if (!readStoredAgentDoneSoundEnabled()) return
  if (!inFront && (await isSmithInFront())) return
  await playSound("needs-input")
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

function showQuestionToast(agent: AskingAgent) {
  const id = toastId(agent.id)
  const { title, body } = questionNotice({
    title: agent.title,
    question: agent.text,
  })
  toast.info(title, {
    id,
    className: QUESTION_TOAST_CLASS,
    icon: <MessageCircleQuestionIcon className="size-4" />,
    description: body,
    duration: QUESTION_TOAST_MS,
    action: { label: "Open", onClick: () => open(agent) },
  })
}
