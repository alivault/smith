/**
 * Markdown to native views: `marked` makes the tokens, and each token
 * becomes a Text or a View. Code blocks and tables scroll sideways.
 */
import * as WebBrowser from "expo-web-browser"
import { Lexer, type Token, type Tokens } from "marked"
import { memo, useMemo, type ReactNode } from "react"
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from "react-native"

import { colors, type } from "./theme"

function openLink(href: string) {
  if (/^https?:/i.test(href)) void WebBrowser.openBrowserAsync(href)
  else void Linking.openURL(href).catch(() => undefined)
}

function inline(tokens: Token[] | undefined, key = "i"): ReactNode[] {
  if (!tokens) return []
  return tokens.map((token, index) => {
    const k = `${key}.${index}`
    switch (token.type) {
      case "strong":
        return (
          <Text key={k} style={styles.strong}>
            {inline((token as Tokens.Strong).tokens, k)}
          </Text>
        )
      case "em":
        return (
          <Text key={k} style={styles.em}>
            {inline((token as Tokens.Em).tokens, k)}
          </Text>
        )
      case "del":
        return (
          <Text key={k} style={styles.del}>
            {inline((token as Tokens.Del).tokens, k)}
          </Text>
        )
      case "codespan":
        return (
          <Text key={k} style={styles.codespan}>
            {decode((token as Tokens.Codespan).text)}
          </Text>
        )
      case "link": {
        const link = token as Tokens.Link
        return (
          <Text
            key={k}
            style={styles.link}
            onPress={() => openLink(link.href)}
            accessibilityRole="link"
          >
            {inline(link.tokens, k)}
          </Text>
        )
      }
      case "image": {
        const image = token as Tokens.Image
        return (
          <Text
            key={k}
            style={styles.link}
            onPress={() => openLink(image.href)}
          >
            {image.text || image.href}
          </Text>
        )
      }
      case "br":
        return "\n"
      case "text": {
        const text = token as Tokens.Text
        return text.tokens ? (
          <Text key={k}>{inline(text.tokens, k)}</Text>
        ) : (
          decode(text.text)
        )
      }
      case "escape":
        return (token as Tokens.Escape).text
      case "html":
        return (token as Tokens.HTML).text
      default:
        return "raw" in token ? String(token.raw) : ""
    }
  })
}

function decode(text: string) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
}

function block(token: Token, key: string, textStyle: TextStyle): ReactNode {
  switch (token.type) {
    case "space":
      return null
    case "heading": {
      const heading = token as Tokens.Heading
      const style =
        heading.depth <= 1
          ? type.title2
          : heading.depth === 2
            ? type.title3
            : type.headline
      return (
        <Text key={key} style={[styles.text, style]} selectable>
          {inline(heading.tokens, key)}
        </Text>
      )
    }
    case "paragraph":
      return (
        <Text key={key} style={[styles.text, textStyle]} selectable>
          {inline((token as Tokens.Paragraph).tokens, key)}
        </Text>
      )
    case "text": {
      const text = token as Tokens.Text
      return (
        <Text key={key} style={[styles.text, textStyle]} selectable>
          {text.tokens ? inline(text.tokens, key) : decode(text.text)}
        </Text>
      )
    }
    case "code": {
      const code = token as Tokens.Code
      return (
        <View key={key} style={styles.codeBlock}>
          {code.lang ? <Text style={styles.codeLang}>{code.lang}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text style={styles.code} selectable>
              {code.text}
            </Text>
          </ScrollView>
        </View>
      )
    }
    case "blockquote":
      return (
        <View key={key} style={styles.quote}>
          {blocks((token as Tokens.Blockquote).tokens, key, {
            ...textStyle,
            color: colors.secondaryLabel as unknown as string,
          })}
        </View>
      )
    case "list": {
      const list = token as Tokens.List
      const start = typeof list.start === "number" ? list.start : 1
      return (
        <View key={key} style={styles.list}>
          {list.items.map((item, index) => (
            <View key={`${key}.${index}`} style={styles.listItem}>
              <Text style={[styles.text, textStyle, styles.bullet]}>
                {item.task
                  ? item.checked
                    ? "☑"
                    : "☐"
                  : list.ordered
                    ? `${start + index}.`
                    : "•"}
              </Text>
              <View style={styles.listBody}>
                {blocks(item.tokens, `${key}.${index}`, textStyle)}
              </View>
            </View>
          ))}
        </View>
      )
    }
    case "table": {
      const table = token as Tokens.Table
      return (
        <ScrollView
          key={key}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tableScroll}
        >
          <View style={styles.table}>
            <View style={[styles.tableRow, styles.tableHeader]}>
              {table.header.map((cell, index) => (
                <Text
                  key={index}
                  style={[
                    styles.text,
                    type.subheadline,
                    styles.cell,
                    styles.strong,
                  ]}
                >
                  {inline(cell.tokens, `${key}.h${index}`)}
                </Text>
              ))}
            </View>
            {table.rows.map((row, rowIndex) => (
              <View key={rowIndex} style={styles.tableRow}>
                {row.map((cell, index) => (
                  <Text
                    key={index}
                    style={[styles.text, type.subheadline, styles.cell]}
                    selectable
                  >
                    {inline(cell.tokens, `${key}.${rowIndex}.${index}`)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )
    }
    case "hr":
      return <View key={key} style={styles.hr} />
    case "html":
      return (
        <Text key={key} style={[styles.text, textStyle]} selectable>
          {(token as Tokens.HTML).text}
        </Text>
      )
    default:
      return "raw" in token && typeof token.raw === "string" ? (
        <Text key={key} style={[styles.text, textStyle]} selectable>
          {token.raw}
        </Text>
      ) : null
  }
}

function blocks(tokens: Token[], key: string, textStyle: TextStyle) {
  return tokens
    .map((token, index) => block(token, `${key}.${index}`, textStyle))
    .filter((node) => node !== null)
}

export const Markdown = memo(function Markdown({
  text,
  style,
}: {
  text: string
  style?: TextStyle
}) {
  const tokens = useMemo(() => {
    try {
      return Lexer.lex(text, { gfm: true })
    } catch {
      return [{ type: "paragraph", raw: text, text, tokens: [] } as Token]
    }
  }, [text])
  return (
    <View style={styles.root}>{blocks(tokens, "m", style ?? type.body)}</View>
  )
})

const styles = StyleSheet.create({
  root: { gap: 10 },
  text: { color: colors.label, ...type.body },
  strong: { fontWeight: "600" },
  em: { fontStyle: "italic" },
  del: { textDecorationLine: "line-through" },
  codespan: {
    fontFamily: "Menlo",
    fontSize: 15,
    backgroundColor: colors.tertiaryFill,
  },
  link: { color: colors.link },
  codeBlock: {
    backgroundColor: colors.secondaryBackground,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  codeLang: { ...type.caption, color: colors.secondaryLabel },
  code: { ...type.mono, color: colors.label },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: colors.separator,
    paddingLeft: 12,
    gap: 8,
  },
  list: { gap: 6 },
  listItem: { flexDirection: "row", gap: 8 },
  bullet: { minWidth: 14, color: colors.secondaryLabel },
  listBody: { flex: 1, gap: 6 },
  tableScroll: { flexGrow: 0 },
  table: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    borderRadius: 8,
    overflow: "hidden",
  },
  tableHeader: { backgroundColor: colors.secondaryBackground },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  cell: {
    minWidth: 90,
    maxWidth: 260,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: colors.separator },
})
