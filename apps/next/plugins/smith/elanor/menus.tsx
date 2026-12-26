// Smith's dropdown menu, command menu and tooltip for Roam's own screens. The
// host keeps deciding what is in them, where they open and which keys work.
import { Autocomplete } from "@base-ui/react/autocomplete"
import { Dialog } from "@base-ui/react/dialog"
import { Menu } from "@base-ui/react/menu"
import { Tooltip } from "@base-ui/react/tooltip"
import { tipDelay } from "../ui/tip-delay.ts"
import type * as Elanor from "@earendil-works/elanor-react"
import type * as Host from "@earendil-works/pi-roam/v1/web"
import {
  type ComponentProps,
  type ComponentType,
  createContext,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useContext,
  useRef,
} from "react"
import { SearchIcon, XIcon } from "../ui/icons.ts"
import { groupOf, groups } from "./commands.ts"

const control = (name: string) => ({ "data-smith-control": name })

type ItemParts = {
  children?: ReactNode
  icon?: ReactNode
  endAdornment?: ReactNode
}
function ItemContent({ children, icon, endAdornment }: ItemParts) {
  return (
    <>
      {icon && <span data-part="icon">{icon}</span>}
      <span data-part="label">{children}</span>
      {endAdornment && <span data-part="end">{endAdornment}</span>}
    </>
  )
}
function MenuItem({
  children,
  icon,
  endAdornment,
  ...props
}: Elanor.MenuItemProps) {
  return (
    <Menu.Item {...props} {...control("menu-item")}>
      <ItemContent icon={icon} endAdornment={endAdornment}>
        {children}
      </ItemContent>
    </Menu.Item>
  )
}
function MenuLinkItem({
  children,
  icon,
  endAdornment,
  ...props
}: Elanor.MenuLinkItemProps) {
  return (
    <Menu.LinkItem {...props} {...control("menu-item")}>
      <ItemContent icon={icon} endAdornment={endAdornment}>
        {children}
      </ItemContent>
    </Menu.LinkItem>
  )
}
const MenuGroup = (props: ComponentProps<typeof Menu.Group>) => (
  <Menu.Group {...props} {...control("menu-group")} />
)
const MenuGroupLabel = (props: ComponentProps<typeof Menu.GroupLabel>) => (
  <Menu.GroupLabel {...props} {...control("menu-label")} />
)
const MenuSeparator = (props: ComponentProps<typeof Menu.Separator>) => (
  <Menu.Separator {...props} {...control("menu-separator")} />
)

/** The host's popup keeps its command scope and position. We mark it. */
function marked<P extends object>(Popup: ComponentType<P>, name: string) {
  return function MarkedPopup(props: P) {
    return <Popup {...props} {...control(name)} />
  }
}
export function menus(host: typeof Host) {
  const parts = {
    Item: MenuItem,
    LinkItem: MenuLinkItem,
    Group: MenuGroup,
    GroupLabel: MenuGroupLabel,
    Separator: MenuSeparator,
  }
  const own = (menu: typeof host.Menu | typeof host.ContextMenu) => ({
    ...menu,
    ...parts,
    Popup: marked(menu.Popup, "menu"),
  })
  return {
    Menu: own(host.Menu),
    ContextMenu: own(host.ContextMenu),
    Popover: {
      ...host.Popover,
      Popup: marked(host.Popover.Popup, "popover"),
    },
  }
}

const TooltipPositioner = ({
  sideOffset = 4,
  ...props
}: Tooltip.Positioner.Props) => (
  <Tooltip.Positioner {...props} sideOffset={sideOffset} />
)
const TooltipPopup = (props: Tooltip.Popup.Props) => (
  <Tooltip.Popup {...props} {...control("tooltip")} />
)
const TooltipRoot = (props: Tooltip.Root.Props) => (
  <Tooltip.Root disableHoverablePopup {...props} />
)
const TooltipTrigger = (props: Tooltip.Trigger.Props) => (
  <Tooltip.Trigger delay={tipDelay} {...props} />
)
export const tooltip = {
  Root: TooltipRoot,
  Trigger: TooltipTrigger,
  Positioner: TooltipPositioner,
  Popup: TooltipPopup,
}

// The command menu. Its field controls the list: the best match is selected as
// results come in and the arrow keys move from there.
const Close = createContext(() => {})
function CommandRoot({ actionsRef, ...props }: Dialog.Root.Props) {
  const own = useRef<Dialog.Root.Actions | null>(null)
  const actions = actionsRef ?? own
  return (
    <Close value={() => actions.current?.close()}>
      <Dialog.Root {...props} actionsRef={actions} />
    </Close>
  )
}
function CommandPopup({
  backdropVariant: _,
  value,
  defaultValue,
  onValueChange,
  children,
  ...props
}: Elanor.SearchDialogPopupProps) {
  return (
    <Dialog.Portal>
      <Dialog.Backdrop {...control("overlay")} />
      <Dialog.Popup {...props} {...control("command")}>
        <Autocomplete.Root
          inline
          open
          mode="none"
          autoHighlight="always"
          keepHighlight
          value={value}
          defaultValue={defaultValue}
          onValueChange={onValueChange}
        >
          {children}
        </Autocomplete.Root>
      </Dialog.Popup>
    </Dialog.Portal>
  )
}
const CommandForm = (props: ComponentProps<"form">) => (
  <form role="search" {...props} {...control("command-form")} />
)
/** A modified Enter opens the selected result beside this page, like a click. */
function openBeside(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return
  if (!event.metaKey && !event.ctrlKey && !event.altKey) return
  const { ownerDocument } = event.currentTarget
  const active = event.currentTarget.getAttribute("aria-activedescendant")
  const href =
    active && ownerDocument.getElementById(active)?.getAttribute("href")
  if (!href) return
  event.preventDefault()
  event.stopPropagation()
  ownerDocument.defaultView?.open(href, "_blank", "noopener,noreferrer")
}
function CommandInput({
  onKeyDownCapture,
  ...props
}: Elanor.SearchDialogInputProps) {
  return (
    <span data-part="field">
      <span aria-hidden="true" data-part="icon">
        <SearchIcon />
      </span>
      <Autocomplete.Input
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        {...props}
        {...control("command-input")}
        type="text"
        onKeyDownCapture={(event) => {
          onKeyDownCapture?.(event)
          if (!event.defaultPrevented) openBeside(event)
        }}
      />
    </span>
  )
}
const CommandClose = (props: Dialog.Close.Props) => (
  <Dialog.Close
    {...props}
    {...control("icon-button")}
    data-icon-button=""
    data-density="compact"
    data-hierarchy="tertiary"
  >
    <XIcon />
  </Dialog.Close>
)
const CommandResults = ({ children, ...props }: ComponentProps<"div">) => (
  <div {...props} {...control("command-results")}>
    {children}
  </div>
)
const CommandList = (props: Autocomplete.List.Props) => (
  <Autocomplete.List {...props} {...control("command-list")} />
)
const CommandStatus = (props: Autocomplete.Status.Props) => (
  <Autocomplete.Status {...props} {...control("hidden")} />
)
const CommandMessage = (props: ComponentProps<"div">) => (
  <div {...props} {...control("command-empty")} />
)
const link = ({ children, ...props }: ComponentProps<"a">) => (
  <a {...props}>{children}</a>
)
function CommandResult({
  href,
  value,
  onClick,
  render = link,
  ...props
}: Elanor.SearchDialogResultProps) {
  const close = useContext(Close)
  return (
    <Autocomplete.Item
      {...props}
      {...{ href }}
      {...control("command-item")}
      value={value ?? href}
      render={render as ReactElement}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented && plain(event)) close()
      }}
    />
  )
}
const plain = (event: MouseEvent) =>
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey
const part = (name: string) => (props: ComponentProps<"span">) => (
  <span {...props} {...control(name)} />
)
export const command = {
  Root: CommandRoot,
  Popup: CommandPopup,
  Form: CommandForm,
  Input: CommandInput,
  Close: CommandClose,
  Results: CommandResults,
  List: CommandList,
  Status: CommandStatus,
  Message: CommandMessage,
  Result: CommandResult,
  ResultContext: part("command-context"),
  ResultTitle: part("command-title"),
  ResultExcerpt: part("command-context"),
}

/** Everything the command menu can run, before anything is typed, by subject. */
export function SmithCommands({
  rows,
}: {
  rows: readonly { id: string; row: ReactNode }[]
}) {
  return groups.map((group) => {
    const mine = rows.filter(({ id }) => groupOf(id) === group)
    if (!mine.length) return null
    const id = `smith-commands-${group.replace(/\W+/g, "-").toLowerCase()}`
    return (
      <div
        key={group}
        role="group"
        aria-labelledby={id}
        data-command-group={group}
      >
        <div id={id}>{group}</div>
        {mine.map(({ row }) => row)}
      </div>
    )
  })
}
