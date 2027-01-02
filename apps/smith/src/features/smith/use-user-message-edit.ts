import * as React from "react"

import type { AppShellConversationFrameHandle } from "@/features/smith/app-shell-conversation"
import type { ComposerPanelHandle } from "@/features/smith/composer-panel"
import type { ConversationItemsStore } from "@/features/smith/app-shell-conversation-store"
import type { AgentState, PromptImage } from "@/lib/smith"
import { pinId, replaceAgentKey } from "@/features/smith/agent-rows"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { serializeComposerDraft } from "@/features/smith/composer-utils"
import { pinOrderStore } from "@/features/smith/sidebar-view-state"
import { batch } from "@/features/smith/tanstack-store-utils"
import {
  conversationView,
  cutAtUserMessage,
  PendingUserMessageEdits,
  type ConversationView,
} from "@/features/smith/user-message-edit"
import { settle } from "@/lib/settle"
import { agentListEntryKey, normalizePromptImage } from "@/lib/smith"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

type TreeMoveAnswer = {
  agentId?: string
  editorImages?: Array<{ mimeType: string; data: string }>
}

type ComposerContent = {
  text: string
  skillName: string | undefined
  images: Array<PromptImage>
}

export function useUserMessageEdit({
  viewerContextId,
  agentStateRef,
  setAgentState,
  conversationItemsStore,
  composerPanelRef,
  conversationFrameRef,
  composerTextRef,
  composerSkillRef,
  composerImagesRef,
  replaceComposerDraftRef,
  setComposerImages,
}: {
  viewerContextId: string
  agentStateRef: React.RefObject<AgentState>
  setAgentState: (state: AgentState) => void
  conversationItemsStore: ConversationItemsStore
  composerPanelRef: React.RefObject<ComposerPanelHandle | null>
  conversationFrameRef: React.RefObject<AppShellConversationFrameHandle | null>
  composerTextRef: React.RefObject<string>
  composerSkillRef: React.RefObject<string | undefined>
  composerImagesRef: React.RefObject<Array<PromptImage>>
  replaceComposerDraftRef: React.RefObject<
    (
      value: string,
      target?: AgentState,
      options?: { forceSync?: boolean }
    ) => void
  >
  setComposerImages: (images: Array<PromptImage>) => void
}) {
  const machineId = useMachineId()
  const [pendingEdits] = React.useState(() => new PendingUserMessageEdits())
  const queueRef = React.useRef<Promise<void>>(Promise.resolve())

  const keepPinPlace = (agentId: string, nextAgentId: string | undefined) => {
    if (machineId === LOCAL_MACHINE_ID || !nextAgentId) return
    const place = (id: string) =>
      pinId({ machineId, key: agentListEntryKey({ path: `smith:${id}` }) })
    pinOrderStore().change((order) =>
      replaceAgentKey(order, place(agentId), place(nextAgentId))
    )
  }

  const requestMove = async (
    agentId: string,
    entryId: string,
    client: boolean
  ) => {
    const result = await settle(
      fetchJson<TreeMoveAnswer>(
        buildRequestUrl("/api/agent/tree", {
          machineId,
          contextId: viewerContextId,
          agentId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            targetId: entryId,
            ...(client ? { clientEditor: true } : {}),
          }),
        }
      )
    )
    if (result.ok) keepPinPlace(agentId, result.value.agentId)
    return result
  }

  const showView = (view: ConversationView) => {
    const next = { ...agentStateRef.current, ...view }
    conversationItemsStore.setItems(next.items)
    setAgentState(next)
    return next
  }

  const failed = (error: unknown) => {
    toast.error(
      error instanceof Error ? error.message : "Failed to edit message"
    )
  }

  const send = async (
    entryId: string,
    generation: number,
    before: ConversationView,
    composer: ComposerContent,
    editText: string
  ) => {
    if (!pendingEdits.active) return
    const agentId = agentStateRef.current.agentId
    if (!agentId) return
    const result = await requestMove(agentId, entryId, true)
    if (!result.ok) {
      if (pendingEdits.active) {
        pendingEdits.clear()
        batch(() => {
          const restored = showView(before)
          if (composerTextRef.current === editText) {
            replaceComposerDraftRef.current(
              serializeComposerDraft({
                text: composer.text,
                skillName: composer.skillName,
              }),
              restored,
              { forceSync: true }
            )
            setComposerImages(composer.images)
          }
        })
      }
      failed(result.error)
      return
    }
    const latest = pendingEdits.isLatest(generation)
    const images = (result.value.editorImages ?? [])
      .map(normalizePromptImage)
      .filter((image) => image !== null)
    const fillImages = pendingEdits.settle(
      result.value.agentId,
      images.length > 0
    )
    if (latest && fillImages) setComposerImages(images)
  }

  const editFromServer = async (agentId: string, entryId: string) => {
    const result = await requestMove(agentId, entryId, false)
    if (!result.ok) {
      failed(result.error)
      return
    }
    composerPanelRef.current?.focusPrompt({ preventScroll: true })
  }

  const editUserMessage = (entryId: string, source?: Element) => {
    const state = agentStateRef.current
    const agentId = state.agentId
    if (state.draft || !agentId || state.streaming) return
    const cut = cutAtUserMessage(state, entryId)
    if (!cut) {
      void editFromServer(agentId, entryId)
      return
    }
    const before = conversationView(state)
    const composer: ComposerContent = {
      text: composerTextRef.current,
      skillName: composerSkillRef.current,
      images: composerImagesRef.current,
    }
    const view = conversationView(cut)
    const generation = pendingEdits.start(agentId, view, cut.hasImages)
    const frame = conversationFrameRef.current
    batch(() => {
      const next = { ...agentStateRef.current, ...view }
      if (frame && cut.headItems === state.headItems) {
        frame.cutConversation(view.items, source)
      } else {
        conversationItemsStore.setItems(view.items)
      }
      setAgentState(next)
      replaceComposerDraftRef.current(cut.text, next, { forceSync: true })
      setComposerImages([])
    })
    composerPanelRef.current?.focusPrompt({ preventScroll: true })
    queueRef.current = queueRef.current.then(() =>
      send(entryId, generation, before, composer, cut.text)
    )
  }

  return { pendingEdits, editUserMessage }
}
