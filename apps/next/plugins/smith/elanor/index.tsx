// Smith's controls under the names Roam's own plugins ask Elanor for. The page's
// shared module is Elanor with these on top (lib/settings-patch.mjs), so a
// built-in screen gets Smith's button without a copy of that screen. Keep the
// props, data attributes and focus behavior those plugins rely on. Elanor's own
// composite parts (Composer, Tabs, FileTree) keep their internal controls.
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { Field } from "@base-ui/react/field"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { Select } from "@base-ui/react/select"
import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import type * as Elanor from "@earendil-works/elanor-react"
import type * as Host from "@earendil-works/pi-roam/v1/web"
import type { ComponentProps, ReactNode } from "react"
import { CheckIcon, ChevronDownIcon, SearchIcon } from "../ui/icons.ts"
import { hostIcons } from "./icons.tsx"
import { command, menus, SmithCommands, tooltip } from "./menus.tsx"

const control = (name: string) => ({ "data-smith-control": name })

function Content({
  iconStart,
  iconEnd,
  children,
}: Pick<Elanor.ButtonProps, "iconStart" | "iconEnd"> & {
  children?: ReactNode
}) {
  return (
    <>
      {iconStart && <span aria-hidden="true">{iconStart}</span>}
      {children}
      {iconEnd && <span aria-hidden="true">{iconEnd}</span>}
    </>
  )
}

export function Button({
  hierarchy = "primary",
  semantic = "neutral",
  density = "default",
  iconStart,
  iconEnd,
  pending = false,
  disabled = false,
  focusableWhenDisabled = false,
  type = "button",
  children,
  ...props
}: Elanor.ButtonProps) {
  return (
    <ButtonPrimitive
      {...props}
      {...control("button")}
      type={type}
      disabled={disabled || pending}
      focusableWhenDisabled={focusableWhenDisabled || pending}
      aria-busy={pending || props["aria-busy"]}
      data-density={density}
      data-hierarchy={hierarchy}
      data-semantic={semantic}
    >
      <Content iconStart={iconStart} iconEnd={iconEnd}>
        {children}
      </Content>
    </ButtonPrimitive>
  )
}

export function ButtonLink({
  hierarchy = "primary",
  semantic = "neutral",
  density = "default",
  iconStart,
  iconEnd,
  children,
  ...props
}: Elanor.ButtonLinkProps) {
  return (
    <a
      {...props}
      {...control("button")}
      data-density={density}
      data-hierarchy={hierarchy}
      data-semantic={semantic}
    >
      <Content iconStart={iconStart} iconEnd={iconEnd}>
        {children}
      </Content>
    </a>
  )
}

export function IconButton({
  density = "compact",
  hierarchy = "tertiary",
  semantic = "neutral",
  type = "button",
  ...props
}: Elanor.IconButtonProps) {
  return (
    <ButtonPrimitive
      {...props}
      {...control("icon-button")}
      type={type}
      data-icon-button=""
      data-density={density}
      data-hierarchy={hierarchy}
      data-semantic={semantic}
    />
  )
}

export function Input(props: Elanor.InputProps) {
  return <InputPrimitive type="text" {...props} {...control("input")} />
}

// Through Field.Control, as Elanor does, so a surrounding Field keeps its label,
// error and value state.
export function TextArea({
  ref,
  className,
  style,
  value,
  defaultValue,
  onValueChange,
  monospace = false,
  id,
  name,
  disabled,
  autoFocus,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  ...props
}: Elanor.TextAreaProps) {
  return (
    <Field.Control
      id={id}
      name={name}
      disabled={disabled}
      autoFocus={autoFocus}
      value={value as string}
      defaultValue={defaultValue as string}
      onValueChange={onValueChange}
      className={className}
      style={style}
      aria-describedby={describedBy}
      aria-invalid={invalid}
      render={
        <textarea
          {...props}
          {...control("textarea")}
          ref={ref}
          data-monospace={monospace ? "" : undefined}
        />
      }
    />
  )
}

export function Search({
  icon,
  endAdornment,
  rootClassName,
  density = "default",
  type = "search",
  ...props
}: Elanor.SearchProps) {
  return (
    <span
      {...control("search")}
      data-density={density}
      className={rootClassName}
    >
      <span aria-hidden="true" data-part="icon">
        {icon ?? <SearchIcon />}
      </span>
      <InputPrimitive {...props} {...control("input")} type={type} />
      {endAdornment && <span data-part="end">{endAdornment}</span>}
    </span>
  )
}

const SwitchRoot = (props: SwitchPrimitive.Root.Props) => (
  <SwitchPrimitive.Root {...props} {...control("switch")} />
)
const CheckboxRoot = (props: CheckboxPrimitive.Root.Props) => (
  <CheckboxPrimitive.Root {...props} {...control("checkbox")} />
)
const CheckboxIndicator = ({
  children,
  ...props
}: CheckboxPrimitive.Indicator.Props) => (
  <CheckboxPrimitive.Indicator {...props}>
    {children ?? <CheckIcon />}
  </CheckboxPrimitive.Indicator>
)

// The parts of a dropdown that have a look. Its root and value stay Elanor's.
const Trigger = ({
  density = "default",
  variant = "default",
  ...props
}: ComponentProps<typeof Elanor.Dropdown.Trigger>) => (
  <Select.Trigger
    {...props}
    {...control("trigger")}
    data-density={density}
    data-variant={variant}
  />
)
const Icon = ({ children, ...props }: Select.Icon.Props) => (
  <Select.Icon {...props}>{children ?? <ChevronDownIcon />}</Select.Icon>
)
const Popup = (props: Select.Popup.Props) => (
  <Select.Popup {...props} {...control("popup")} />
)
const Item = (props: ComponentProps<typeof Select.Item>) => (
  <Select.Item {...props} {...control("item")} />
)
const ItemIndicator = ({ children, ...props }: Select.ItemIndicator.Props) => (
  <span data-part="check">
    <Select.ItemIndicator {...props}>
      {children === undefined ? <CheckIcon /> : children}
    </Select.ItemIndicator>
  </span>
)

/** Elanor's module with Smith's controls in place of its own. */
export function withSmith(elanor: typeof Elanor) {
  return {
    ...elanor,
    Button,
    ButtonLink,
    IconButton,
    Input,
    TextArea,
    Search,
    Switch: { Root: SwitchRoot, Thumb: SwitchPrimitive.Thumb },
    Checkbox: {
      ...elanor.Checkbox,
      Root: CheckboxRoot,
      Indicator: CheckboxIndicator,
    },
    Dropdown: {
      ...elanor.Dropdown,
      Trigger,
      Icon,
      Popup,
      Item,
      ItemIndicator,
    },
    SearchDialog: { ...elanor.SearchDialog, ...command, SmithCommands },
    Tooltip: { ...elanor.Tooltip, ...tooltip },
  }
}

/** Roam's own page module, with Smith's icons, menus and popovers. */
export function withSmithWeb(host: typeof Host) {
  return { ...host, ...hostIcons, ...menus(host) }
}
