/**
 * The agent's `show` tool: a diagram, chart, table, HTML page, Markdown,
 * image, or diff for the user, as the web's show card
 * (`features/smith/tool-renderers/show.tsx`).
 */
import { Image } from "expo-image"
import { router } from "expo-router"
import { useMemo, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { WebView } from "react-native-webview"

import { useServer } from "@/lib/server"
import type { ToolBlock } from "@/lib/types"

import { DiagramView } from "./diagram"
import { StaticDiff } from "./git"
import { Markdown } from "./markdown"
import { colors, type } from "./theme"

type ShowDetails = {
  kind: "mermaid" | "chart" | "table" | "html" | "markdown" | "image" | "diff"
  title?: string
  data: unknown
}

type Table = {
  columns: string[]
  rows: Array<Array<string | number | boolean | null>>
}

function TableView({ table }: { table: Table }) {
  const [sort, setSort] = useState<{ column: number; asc: boolean }>()
  const rows = useMemo(() => {
    if (!sort) return table.rows
    return [...table.rows].sort((left, right) => {
      const a = left[sort.column]
      const b = right[sort.column]
      const result =
        typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a ?? "").localeCompare(String(b ?? ""), undefined, {
              numeric: true,
            })
      return sort.asc ? result : -result
    })
  }, [table.rows, sort])
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.table}>
        <View style={[styles.tableRow, styles.tableHeader]}>
          {table.columns.map((column, index) => (
            <Pressable
              key={`${column}:${index}`}
              style={styles.cell}
              onPress={() =>
                setSort((current) =>
                  current?.column === index
                    ? { column: index, asc: !current.asc }
                    : { column: index, asc: true }
                )
              }
              accessibilityRole="button"
              accessibilityLabel={`Sort by ${column}`}
            >
              <Text style={styles.headerText}>
                {column}
                {sort?.column === index ? (sort.asc ? " ▲" : " ▼") : ""}
              </Text>
            </Pressable>
          ))}
        </View>
        {rows.slice(0, 500).map((row, rowIndex) => (
          <View key={rowIndex} style={styles.tableRow}>
            {row.map((value, cellIndex) => (
              <View key={cellIndex} style={styles.cell}>
                <Text
                  style={[
                    styles.cellText,
                    typeof value === "number" && styles.number,
                  ]}
                >
                  {value === null ? "" : String(value)}
                </Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

function HtmlView({ html }: { html: string }) {
  return (
    <WebView
      originWhitelist={["*"]}
      source={{ html }}
      style={styles.html}
      // Scripts run in a blank page, without access to the app or Smith.
      onShouldStartLoadWithRequest={(request) =>
        request.url === "about:blank" || request.navigationType !== "click"
      }
      accessibilityLabel="HTML preview"
    />
  )
}

function ImageView({ path, title }: { path: string; title?: string }) {
  const { server } = useServer()
  // The server gives a saved image as a path on its machine.
  const uri = path.startsWith("/") ? `${server}${path}` : path
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/image", params: { uri } })}
      accessibilityRole="imagebutton"
      accessibilityLabel={`Show ${title ?? "the image"} larger`}
    >
      <Image source={{ uri }} style={styles.image} contentFit="contain" />
    </Pressable>
  )
}

function ShowContent({ details }: { details: ShowDetails }) {
  const { kind, data, title } = details
  switch (kind) {
    case "mermaid":
      return <DiagramView kind="mermaid" source={String(data)} />
    case "chart":
      return <DiagramView kind="vega" source={data} />
    case "table":
      return <TableView table={data as Table} />
    case "html":
      return <HtmlView html={String(data)} />
    case "markdown":
      return <Markdown text={String(data)} />
    case "image":
      return <ImageView path={String(data)} {...(title ? { title } : {})} />
    case "diff":
      return (
        <View style={styles.diff}>
          <StaticDiff patch={String(data)} />
        </View>
      )
    default:
      return null
  }
}

export function ShowCard({ block }: { block: ToolBlock }) {
  const details = (block.details ?? {}) as Partial<ShowDetails>
  const args = (block.args ?? {}) as { title?: string; kind?: string }
  const title = details.title ?? args.title
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      {block.running ? (
        <View style={styles.running}>
          <ActivityIndicator size="small" />
          <Text style={styles.runningText}>
            Preparing {args.kind ?? "output"}…
          </Text>
        </View>
      ) : block.isError || !details.kind ? (
        <Text style={styles.error}>{block.output || "Nothing to show."}</Text>
      ) : (
        <ShowContent details={details as ShowDetails} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: 8,
    padding: 12,
    marginVertical: 4,
    borderRadius: 14,
    backgroundColor: colors.secondaryBackground,
  },
  title: { ...type.subheadline, fontWeight: "600", color: colors.label },
  running: { flexDirection: "row", alignItems: "center", gap: 8 },
  runningText: { ...type.footnote, color: colors.secondaryLabel },
  error: { ...type.footnote, color: colors.red },
  table: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    overflow: "hidden",
    backgroundColor: colors.background,
  },
  tableRow: {
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  tableHeader: { borderTopWidth: 0, backgroundColor: colors.fill },
  cell: {
    minWidth: 72,
    maxWidth: 240,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  headerText: { ...type.caption, fontWeight: "600", color: colors.label },
  cellText: { ...type.caption, color: colors.label },
  number: { textAlign: "right", fontVariant: ["tabular-nums"] },
  html: { height: 384, borderRadius: 8, backgroundColor: "white" },
  image: { width: "100%", height: 260, borderRadius: 8 },
  diff: {
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: colors.background,
  },
})
