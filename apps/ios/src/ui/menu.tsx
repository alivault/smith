/**
 * A native pull-down menu (UIMenu) around any view, from `@expo/ui`'s
 * MenuView. Each item has a handler; submenus nest with `items`.
 */
import { MenuView, type MenuAction } from "@expo/ui/community/menu"
import type { SFSymbol } from "expo-symbols"
import type { ReactNode } from "react"
import type { StyleProp, ViewStyle } from "react-native"

export type MenuItem = {
  title: string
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
