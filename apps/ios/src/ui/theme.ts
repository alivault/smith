/**
 * iOS system colors and text styles, so the app follows light and dark mode,
 * Increase Contrast, and the system tint like a native app.
 */
import {
  DynamicColorIOS,
  PlatformColor,
  StyleSheet,
  type TextStyle,
} from "react-native"

export const colors = {
  label: PlatformColor("label"),
  secondaryLabel: PlatformColor("secondaryLabel"),
  tertiaryLabel: PlatformColor("tertiaryLabel"),
  quaternaryLabel: PlatformColor("quaternaryLabel"),
  background: PlatformColor("systemBackground"),
  groupedBackground: PlatformColor("systemGroupedBackground"),
  secondaryGroupedBackground: PlatformColor("secondarySystemGroupedBackground"),
  secondaryBackground: PlatformColor("secondarySystemBackground"),
  tertiaryBackground: PlatformColor("tertiarySystemBackground"),
  fill: PlatformColor("systemFill"),
  secondaryFill: PlatformColor("secondarySystemFill"),
  tertiaryFill: PlatformColor("tertiarySystemFill"),
  separator: PlatformColor("separator"),
  opaqueSeparator: PlatformColor("opaqueSeparator"),
  tint: PlatformColor("systemBlue"),
  link: PlatformColor("link"),
  red: PlatformColor("systemRed"),
  green: PlatformColor("systemGreen"),
  orange: PlatformColor("systemOrange"),
  gray: PlatformColor("systemGray"),
  indigo: PlatformColor("systemIndigo"),
  yellow: PlatformColor("systemYellow"),
  teal: PlatformColor("systemTeal"),
  /** Lines that a link or `open_file` marks. */
  /** The selected row of a sidebar: the tint, light. */
  selectedFill: DynamicColorIOS({ light: "#D6E7FF", dark: "#1C3A66" }),
  markFill: DynamicColorIOS({ light: "#FFF3B8", dark: "#4A3F0F" }),
  /** Diff lines, like Xcode's comparison view. */
  addedFill: DynamicColorIOS({ light: "#E3F7E5", dark: "#16341C" }),
  removedFill: DynamicColorIOS({ light: "#FCE5E3", dark: "#3E1A17" }),
  addedText: DynamicColorIOS({ light: "#1C7C2C", dark: "#7BD88F" }),
  removedText: DynamicColorIOS({ light: "#B42318", dark: "#FF8A80" }),
}

/** The iOS Dynamic Type styles at the default size. */
export const type = StyleSheet.create({
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700" },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: "600" },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  body: { fontSize: 17, lineHeight: 22 },
  callout: { fontSize: 16, lineHeight: 21 },
  subheadline: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
  mono: { fontFamily: "Menlo", fontSize: 13, lineHeight: 18 },
} satisfies Record<string, TextStyle>)
