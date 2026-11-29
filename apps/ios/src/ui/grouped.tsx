/**
 * Inset grouped lists, like iOS Settings: a section with a header and a
 * footer, and rows with an icon, a title, a detail, and an accessory.
 */
import { SymbolView, type SFSymbol } from "expo-symbols"
import { Children, isValidElement, type ReactNode } from "react"
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type ColorValue,
} from "react-native"

import { colors, type } from "./theme"

export function GroupSection({
  header,
  footer,
  trailing,
  children,
}: {
  header?: string
  footer?: string
  /** A control at the right of the header, such as an add button. */
  trailing?: ReactNode
  children: ReactNode
}) {
  const rows = Children.toArray(children).filter(isValidElement)
  return (
    <View style={styles.section}>
      {header || trailing ? (
        <View style={styles.headerRow}>
          <Text style={styles.header}>{header?.toUpperCase()}</Text>
          {trailing}
        </View>
      ) : null}
      {rows.length > 0 ? (
        <View style={styles.group}>
          {rows.map((row, index) => (
            <View key={row.key ?? index}>
              {index > 0 ? <View style={styles.separator} /> : null}
              {row}
            </View>
          ))}
        </View>
      ) : null}
      {footer ? <Text style={styles.footer}>{footer}</Text> : null}
    </View>
  )
}

export function GroupRow({
  icon,
  iconColor,
  iconNode,
  title,
  subtitle,
  detail,
  chevron = false,
  destructive = false,
  disabled = false,
  accessory,
  onPress,
  onLongPress,
  titleLines = 1,
  subtitleLines = 2,
  mono = false,
  accessibilityLabel,
}: {
  icon?: SFSymbol
  iconColor?: ColorValue
  /** A view in place of the icon, such as a spinner. */
  iconNode?: ReactNode
  title: string
  subtitle?: string
  detail?: string
  chevron?: boolean
  destructive?: boolean
  disabled?: boolean
  accessory?: ReactNode
  onPress?: () => void
  onLongPress?: () => void
  titleLines?: number
  subtitleLines?: number
  mono?: boolean
  accessibilityLabel?: string
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || (!onPress && !onLongPress)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      // A row with a control (a switch) is not one element: VoiceOver
      // reads the title and then the control.
      accessible={!accessory || Boolean(onPress || onLongPress)}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={onPress && disabled ? { disabled: true } : undefined}
    >
      {iconNode ? (
        <View style={styles.icon}>{iconNode}</View>
      ) : icon ? (
        <View
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <SymbolView
            name={icon}
            size={20}
            tintColor={
              disabled
                ? colors.tertiaryLabel
                : (iconColor ?? (destructive ? colors.red : colors.tint))
            }
          />
        </View>
      ) : null}
      <View style={styles.body}>
        <Text
          style={[
            styles.title,
            mono && type.mono,
            destructive && { color: colors.red },
            disabled && { color: colors.tertiaryLabel },
          ]}
          numberOfLines={titleLines}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={subtitleLines}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {detail ? (
        <Text style={styles.detail} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
      {accessory}
      {chevron ? (
        <SymbolView
          name="chevron.right"
          size={13}
          weight="semibold"
          tintColor={colors.tertiaryLabel}
        />
      ) : null}
    </Pressable>
  )
}

/**
 * A row of a long inset grouped list in a FlatList, where a GroupSection
 * would render all rows at once: it rounds the first and the last row and
 * draws the separators itself.
 */
export function GroupListRow({
  first,
  last,
  children,
}: {
  first: boolean
  last: boolean
  children: ReactNode
}) {
  return (
    <View
      style={[
        styles.listRow,
        first && styles.listFirst,
        last && styles.listLast,
      ]}
    >
      {first ? null : <View style={styles.separator} />}
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  section: { marginTop: 22 },
  listRow: {
    marginHorizontal: 16,
    overflow: "hidden",
    backgroundColor: colors.secondaryGroupedBackground,
  },
  listFirst: {
    marginTop: 16,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  listLast: {
    marginBottom: 8,
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 36,
    marginBottom: 6,
    minHeight: 22,
  },
  header: { ...type.footnote, color: colors.secondaryLabel, flex: 1 },
  group: {
    marginHorizontal: 16,
    borderRadius: 26,
    overflow: "hidden",
    backgroundColor: colors.secondaryGroupedBackground,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginLeft: 58,
  },
  footer: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 36,
    marginTop: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 50,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 18,
    backgroundColor: colors.secondaryGroupedBackground,
  },
  pressed: { backgroundColor: colors.fill },
  icon: { width: 30, alignItems: "center" },
  body: { flex: 1, gap: 2 },
  title: { ...type.body, color: colors.label },
  subtitle: { ...type.footnote, color: colors.secondaryLabel },
  detail: { ...type.body, color: colors.secondaryLabel, maxWidth: 160 },
})
