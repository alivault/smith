/** A short message at the top of a screen that hides itself. */
import { SymbolView, type SFSymbol } from "expo-symbols"
import { useEffect } from "react"
import { Pressable, StyleSheet, Text } from "react-native"
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated"

import { colors, type } from "./theme"

export type BannerMessage = {
  text: string
  kind: "info" | "success" | "warning" | "error"
  /** A tap does this, then hides the banner. */
  onPress?: () => void
}

const ICONS: Record<BannerMessage["kind"], SFSymbol> = {
  info: "info.circle.fill",
  success: "checkmark.circle.fill",
  warning: "exclamationmark.triangle.fill",
  error: "xmark.octagon.fill",
}

const TINTS = {
  info: colors.tint,
  success: colors.green,
  warning: colors.orange,
  error: colors.red,
}

export function Banner({
  message,
  onHide,
}: {
  message: BannerMessage | undefined
  onHide: () => void
}) {
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(onHide, message.kind === "error" ? 8000 : 4000)
    return () => clearTimeout(timer)
  }, [message, onHide])
  if (!message?.text) return null
  return (
    <Animated.View
      entering={FadeInUp}
      exiting={FadeOutUp}
      style={styles.wrap}
      pointerEvents="box-none"
    >
      <Pressable
        onPress={() => {
          message.onPress?.()
          onHide()
        }}
        style={styles.banner}
        accessibilityRole={message.onPress ? "button" : "alert"}
      >
        <SymbolView
          name={ICONS[message.kind]}
          size={18}
          tintColor={TINTS[message.kind]}
        />
        <Text style={styles.text} numberOfLines={3}>
          {message.text}
        </Text>
        {message.onPress ? (
          <SymbolView
            name="chevron.right"
            size={12}
            weight="semibold"
            tintColor={colors.tertiaryLabel}
          />
        ) : null}
      </Pressable>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    top: 8,
    left: 16,
    right: 16,
    zIndex: 10,
    alignItems: "center",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: colors.secondaryGroupedBackground,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  text: { ...type.subheadline, color: colors.label, flexShrink: 1 },
})
