/**
 * The shell of the app. On iPad (with a saved server), a native split view
 * (`UISplitViewController`): the agents in the sidebar column, and the
 * stack of screens in the detail column. On iPhone, the stack alone.
 */
import { Slot } from "expo-router"
import { SplitView } from "expo-router/unstable-split-view"
import { useEffect } from "react"
import { Platform } from "react-native"

import { setSplitActive, SplitContext } from "@/lib/layout"
import { useServer } from "@/lib/server"
import { AgentsList } from "./agents-list"

const IS_PAD = Platform.OS === "ios" && Platform.isPad

export function Shell() {
  const { server } = useServer()
  const split = IS_PAD && Boolean(server)
  useEffect(() => setSplitActive(split), [split])
  if (!split) return <Slot />
  return (
    <SplitContext value={true}>
      <SplitView
        preferredDisplayMode="oneBesideSecondary"
        preferredSplitBehavior="tile"
        columnMetrics={{
          minimumPrimaryColumnWidth: 320,
          maximumPrimaryColumnWidth: 420,
          preferredPrimaryColumnWidthOrFraction: 0.32,
        }}
      >
        <SplitView.Column>
          <AgentsList sidebar />
        </SplitView.Column>
      </SplitView>
    </SplitContext>
  )
}
