/**
 * A native pull-down menu (UIMenu) around any view, from `@expo/ui`'s
 * MenuView. Each item has a handler; submenus nest with `items`.
 */
import { MenuView, type MenuAction } from "@expo/ui/community/menu"
import {
  Button,
  ContextMenu,
  Host,
  Menu as SwiftMenu,
  RNHostView,
  Section,
  Toggle,
} from "@expo/ui/swift-ui"
import { disabled } from "@expo/ui/swift-ui/modifiers"
import type { SFSymbol } from "expo-symbols"
import type { ReactNode } from "react"
import {
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native"

export type MenuItem = {
  title: string
  /** A second line under the title. */
  subtitle?: string
  icon?: SFSymbol
  checked?: boolean
  destructive?: boolean
  disabled?: boolean
  hidden?: boolean
  /** Show the submenu's items in this menu, with a separator. */
  inline?: boolean
  onPress?: () => void
  items?: MenuItem[]
}

function toActions(
  items: MenuItem[],
  handlers: Map<string, () => void>,
  prefix: string
): MenuAction[] {
  return items.map((item, index) => {
    const id = `${prefix}${index}`
    if (item.onPress) handlers.set(id, item.onPress)
    return {
      id,
      title: item.title,
      ...(item.subtitle ? { subtitle: item.subtitle } : {}),
      ...(item.icon ? { image: item.icon } : {}),
      ...(item.checked !== undefined
        ? { state: item.checked ? ("on" as const) : ("off" as const) }
        : {}),
      attributes: {
        ...(item.destructive ? { destructive: true } : {}),
        ...(item.disabled ? { disabled: true } : {}),
        ...(item.hidden ? { hidden: true } : {}),
      },
      ...(item.items
        ? { subactions: toActions(item.items, handlers, `${id}.`) }
        : {}),
      ...(item.inline ? { displayInline: true } : {}),
    }
  })
}

export function Menu({
  items,
  title,
  longPress = false,
  style,
  children,
  testID,
}: {
  items: MenuItem[]
  title?: string
  /** Open on touch and hold (a context menu), not on tap. */
  longPress?: boolean
  style?: StyleProp<ViewStyle>
  children: ReactNode
  testID?: string
}) {
  const handlers = new Map<string, () => void>()
  const actions = toActions(items, handlers, "m")
  return (
    <MenuView
      actions={actions}
      {...(title ? { title } : {})}
      shouldOpenOnLongPress={longPress}
      onPressAction={({ nativeEvent }) => handlers.get(nativeEvent.event)?.()}
      {...(style ? { style } : {})}
      {...(testID ? { testID } : {})}
    >
      {children}
    </MenuView>
  )
}

function renderItems(items: MenuItem[]): ReactNode[] {
  return items.map((item, index) => {
    if (item.hidden) return null
    if (item.items) {
      const children = renderItems(item.items)
      return item.inline ? (
        <Section key={index} title={item.title}>
          {children}
        </Section>
      ) : (
        <SwiftMenu
          key={index}
          label={item.title}
          {...(item.icon ? { systemImage: item.icon } : {})}
        >
          {children}
        </SwiftMenu>
      )
    }
    const modifiers = item.disabled ? [disabled(true)] : undefined
    if (item.checked !== undefined)
      return (
        <Toggle
          key={index}
          label={item.title}
          {...(item.icon ? { systemImage: item.icon } : {})}
          isOn={item.checked}
          onIsOnChange={() => item.onPress?.()}
          {...(modifiers ? { modifiers } : {})}
        />
      )
    return (
      <Button
        key={index}
        label={item.title}
        {...(item.icon ? { systemImage: item.icon } : {})}
        {...(item.destructive ? { role: "destructive" as const } : {})}
        {...(modifiers ? { modifiers } : {})}
        onPress={() => item.onPress?.()}
      />
    )
  })
}

/**
 * A menu around a full-width row: a context menu (touch and hold), or with
 * `tap`, a menu that opens on a tap. `MenuView` sizes its host to the
 * content, so a row would lose its width; this host takes the full width
 * and only matches the height of the row. The SwiftUI host does not limit
 * the width of its React content, so `width` sets it (by default the
 * window width less the list margins).
 */
export function ContextMenuRow({
  items,
  title,
  tap = false,
  width,
  children,
}: {
  items: MenuItem[]
  title?: string
  tap?: boolean
  width?: number
  children: ReactNode
}) {
  const window = useWindowDimensions()
  const body = renderItems(items)
  const content = title ? <Section title={title}>{body}</Section> : body
  const trigger = (
    <RNHostView matchContents={{ vertical: true }}>
      <View style={{ width: width ?? window.width - 32 }}>{children}</View>
    </RNHostView>
  )
  return (
    <Host matchContents={{ vertical: true }} style={{ width: "100%" }}>
      {tap ? (
        <SwiftMenu label={trigger}>{content}</SwiftMenu>
      ) : (
        <ContextMenu>
          <ContextMenu.Trigger>{trigger}</ContextMenu.Trigger>
          <ContextMenu.Items>{content}</ContextMenu.Items>
        </ContextMenu>
      )}
    </Host>
  )
}
