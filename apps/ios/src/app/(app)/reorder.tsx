/**
 * Drag to reorder the projects, the pins, or the machines, as the web's
 * sidebar does with drag and drop. Touch and hold a row (or drag its
 * handle), then move it. Each move is saved at once: projects and pins in
 * the server's sidebar state (shared with the web), machines on this
 * device (the web keeps its machine order per browser).
 */
import { router, Stack, useLocalSearchParams } from "expo-router"
import { SymbolView } from "expo-symbols"
import { memo, useEffect, useState } from "react"
import { Alert, Pressable, StyleSheet, Text, View } from "react-native"
import ReorderableList, {
  reorderItems,
  useIsActive,
  useReorderableDrag,
  type ReorderableListReorderEvent,
} from "react-native-reorderable-list"

import { agentKey } from "@/lib/agent-list"
import { projectName, shortPath } from "@/lib/format"
import * as Haptics from "@/lib/haptics"
import { useOrderedMachines } from "@/lib/machines"
import { setPrefs } from "@/lib/prefs"
import { useAgents } from "@/lib/use-agents"
import { colors, type } from "@/ui/theme"

type Kind = "projects" | "pins" | "machines"
type Row = { key: string; title: string; subtitle?: string }

const TITLES: Record<Kind, string> = {
  projects: "Reorder Projects",
  pins: "Reorder Pins",
  machines: "Reorder Machines",
}

const ReorderRow = memo(function ReorderRow({
  row,
  first,
  last,
}: {
  row: Row
  first: boolean
  last: boolean
}) {
  const drag = useReorderableDrag()
  const active = useIsActive()
  return (
    <Pressable
      onLongPress={drag}
      delayLongPress={200}
      style={[
        styles.row,
        first && styles.firstRow,
        last && styles.lastRow,
        active && styles.activeRow,
      ]}
      accessibilityHint="Touch and hold, then drag to move"
    >
      <View style={[styles.rowInner, !first && !active && styles.separator]}>
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={1}>
            {row.title}
          </Text>
          {row.subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {row.subtitle}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPressIn={drag}
          hitSlop={12}
          accessibilityLabel={`Move ${row.title}`}
        >
          <SymbolView
            name="line.3.horizontal"
            size={20}
            tintColor={colors.tertiaryLabel}
          />
        </Pressable>
      </View>
    </Pressable>
  )
})

export default function ReorderScreen() {
  const { kind: rawKind } = useLocalSearchParams<{ kind?: string }>()
  const kind: Kind =
    rawKind === "pins" || rawKind === "machines" ? rawKind : "projects"
  const { data, allAgents, actions } = useAgents()
  const machines = useOrderedMachines()

  const source = (): Row[] => {
    if (kind === "projects")
      return data.projects.map((path) => ({
        key: path,
        title: projectName(path),
        subtitle: shortPath(path),
      }))
    if (kind === "pins")
      return data.pinnedKeys.map((key) => {
        const agent = allAgents.find((entry) => agentKey(entry) === key)
        return {
          key,
          title: agent?.title || "Agent",
          ...(agent?.cwd ? { subtitle: projectName(agent.cwd) } : {}),
        }
      })
    return machines.all.map((machine) => ({
      key: machine.id,
      title: machine.label,
      subtitle: machines.isHidden(machine)
        ? "Hidden in the machine menu"
        : machine.target || "This computer",
    }))
  }

  const [rows, setRows] = useState<Row[]>(source)
  // Take new data, but not while the user moves rows.
  const sourceKey = source()
    .map((row) => row.key)
    .join("\n")
  useEffect(() => {
    setRows(source())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey])

  const onReorder = ({ from, to }: ReorderableListReorderEvent) => {
    const next = reorderItems(rows, from, to)
    setRows(next)
    void Haptics.selectionAsync()
    const keys = next.map((row) => row.key)
    const save =
      kind === "projects"
        ? actions.setProjectOrder(keys)
        : kind === "pins"
          ? actions.setPinOrder(keys)
          : Promise.resolve(setPrefs({ machineOrder: keys }))
    void Promise.resolve(save).catch((reason: unknown) =>
      Alert.alert(
        "Could not save the order",
        reason instanceof Error ? reason.message : String(reason)
      )
    )
  }

  return (
    <>
      <Stack.Screen options={{ title: TITLES[kind] }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <ReorderableList
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        data={rows}
        keyExtractor={(row) => row.key}
        onReorder={onReorder}
        renderItem={({ item, index }) => (
          <ReorderRow
            row={item}
            first={index === 0}
            last={index === rows.length - 1}
          />
        )}
        ListHeaderComponent={
          <Text style={styles.footer}>
            Touch and hold a row, or drag its handle.
          </Text>
        }
        ListEmptyComponent={
          <Text style={styles.footer}>Nothing to reorder.</Text>
        }
      />
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  content: { paddingHorizontal: 16, paddingBottom: 40 },
  footer: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 20,
    marginVertical: 10,
  },
  row: { backgroundColor: colors.secondaryGroupedBackground },
  firstRow: { borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  lastRow: { borderBottomLeftRadius: 14, borderBottomRightRadius: 14 },
  activeRow: {
    borderRadius: 14,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  separator: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  text: { flex: 1, gap: 2 },
  title: { ...type.body, color: colors.label },
  subtitle: { ...type.footnote, color: colors.secondaryLabel },
})
