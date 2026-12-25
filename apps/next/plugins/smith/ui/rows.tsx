import type {
  ActionRowProps,
  CheckRowProps,
  ChoiceRowProps,
  InputRowProps,
  More,
  PickRowProps,
  RowData,
  RowListProps,
  RowNoteProps,
  SearchFieldProps,
  SwitchRowProps,
  TextRowProps,
  ValueRowProps,
} from "@earendil-works/pi-roam/v1/web/kit"
import { useNarrowViewport, usePopup } from "@earendil-works/pi-roam/v1/web"
import {
  type ComponentType,
  type ReactElement,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { Button } from "./button.tsx"
import { Checkbox } from "./checkbox.tsx"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  SearchIcon,
  XIcon,
} from "./icons.ts"
import { Input } from "./input.tsx"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select.tsx"
import { Switch } from "./switch.tsx"
import { cn } from "./utils.ts"

// Smith's implementation of the host's row tokens. Every plugin that describes
// its settings with ValueRow, SwitchRow and friends is drawn with these.

/** A group of rows: one bordered card with hairlines between its rows. */
export function RowList({ children, data }: RowListProps) {
  return (
    <ul
      data-smith-ui=""
      data-smith-reset=""
      data-smith-rows=""
      className="m-0 flex w-full min-w-0 flex-col divide-y divide-border self-stretch overflow-hidden rounded-lg border border-border bg-card font-sans text-sm text-card-foreground empty:hidden [&+[data-smith-rows]]:mt-3"
      {...data}
    >
      {children}
    </ul>
  )
}

export function RowHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h3
      data-smith-ui=""
      data-smith-row-heading=""
      className="m-0 pt-6 pb-2 font-sans text-sm leading-5 font-medium text-foreground first:pt-0 [section+section>&]:pt-6!"
    >
      {children}
    </h3>
  )
}

export function RowNote({ children, Icon, end, data }: RowNoteProps) {
  return (
    <div
      data-smith-ui=""
      data-smith-row-note=""
      className="flex min-w-0 items-start gap-2 py-2 font-sans text-[0.8125rem] leading-5 text-muted-foreground [&_svg]:size-3.5"
      {...data}
    >
      {Icon && (
        <span className="flex h-5 shrink-0 items-center" aria-hidden="true">
          <Icon />
        </span>
      )}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {children}
      </span>
      {end}
    </div>
  )
}

const row =
  "flex min-h-11 w-full min-w-0 items-center gap-3 px-3 py-2 text-start text-sm outline-none pointer-coarse:min-h-12"
const pressable =
  "cursor-pointer transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"

type RowAct = More & {
  readonly Icon?: ComponentType
  /** The host draws a menu around the trigger instead of opening a sheet. */
  readonly renderMenu?: (trigger: ReactElement) => ReactNode
}

function MoreButton({ more }: { more: RowAct }) {
  const Icon = more.Icon ?? EllipsisIcon
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="me-2 pointer-coarse:size-10"
      aria-label={more.label}
      onClick={more.renderMenu ? undefined : more.onChoose}
      {...more.data}
    >
      <Icon />
    </Button>
  )
  return more.renderMenu ? more.renderMenu(trigger) : trigger
}

function RowItem({
  Icon,
  children,
  as,
  href,
  onClick,
  disabled,
  current,
  depth,
  data,
  more,
  aside,
  expanded,
  className,
}: {
  Icon?: ComponentType | undefined
  children: ReactNode
  as: "div" | "button" | "link"
  href?: string | undefined
  onClick?: (() => void) | undefined
  disabled?: boolean | undefined
  current?: boolean | undefined
  depth?: number | undefined
  data?: RowData | undefined
  more?: RowAct | undefined
  aside?: ReactNode
  expanded?: boolean
  className?: string
}) {
  const shared = {
    "data-smith-reset": "",
    "data-smith-row": "",
    "aria-current": current ? ("true" as const) : undefined,
    style: depth
      ? { paddingInlineStart: `${0.75 + depth * 1.25}rem` }
      : undefined,
    ...data,
  }
  const content = (
    <>
      {Icon && (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4"
        >
          <Icon />
        </span>
      )}
      {children}
    </>
  )
  const look = cn(row, current && "bg-muted", className)
  return (
    <li className="relative flex min-w-0 items-center">
      {as === "button" ? (
        <button
          type="button"
          {...shared}
          aria-expanded={expanded}
          className={cn(look, pressable)}
          disabled={disabled}
          onClick={onClick}
        >
          {content}
        </button>
      ) : as === "link" ? (
        <a {...shared} className={cn(look, pressable)} href={href}>
          {content}
        </a>
      ) : (
        <div {...shared} className={cn(look, disabled && "opacity-60")}>
          {content}
        </div>
      )}
      {aside && <span className="flex shrink-0 pe-3">{aside}</span>}
      {more && <MoreButton more={more} />}
    </li>
  )
}

function Label({
  label,
  description,
  id,
  descriptionId,
}: {
  label: ReactNode
  description?: ReactNode
  id?: string
  descriptionId?: string | undefined
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span id={id} className="leading-5 [overflow-wrap:anywhere]">
        {label}
      </span>
      {description !== undefined && description !== null && (
        <span
          id={descriptionId}
          className="text-[0.8125rem] leading-[1.125rem] [overflow-wrap:anywhere] text-muted-foreground"
        >
          {description}
        </span>
      )}
    </span>
  )
}
function End({ children }: { children: ReactNode }) {
  return (
    <span className="flex max-w-[55%] min-w-0 shrink-0 items-center justify-end gap-1.5 text-[0.8125rem] text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0">
      {children}
    </span>
  )
}
const Chevron = () => (
  <ChevronRightIcon
    className="text-muted-foreground/70 rtl:rotate-180"
    aria-hidden="true"
  />
)

export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  more,
  href,
  Icon,
  data,
}: SwitchRowProps) {
  const id = useId()
  const control = (
    <Switch
      id={href ? undefined : id}
      aria-labelledby={`${id}-label`}
      aria-describedby={
        description === undefined ? undefined : `${id}-description`
      }
      checked={checked}
      disabled={!onChange || disabled}
      onCheckedChange={(on) => onChange?.(on)}
      {...data}
    />
  )
  const words = (
    <Label
      id={`${id}-label`}
      descriptionId={`${id}-description`}
      label={label}
      description={description}
    />
  )
  if (href !== undefined)
    return (
      <RowItem as="link" href={href} Icon={Icon} aside={control}>
        {words}
      </RowItem>
    )
  return (
    <RowItem as="div" Icon={Icon} more={more} disabled={!onChange}>
      <label
        htmlFor={id}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
      >
        {words}
        {control}
      </label>
    </RowItem>
  )
}

export function CheckRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  data,
}: CheckRowProps) {
  const id = useId()
  return (
    <RowItem as="div" disabled={!onChange}>
      <label
        htmlFor={id}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
      >
        <Label
          id={`${id}-label`}
          descriptionId={`${id}-description`}
          label={label}
          description={description}
        />
        <Checkbox
          id={id}
          aria-labelledby={`${id}-label`}
          aria-describedby={
            description === undefined ? undefined : `${id}-description`
          }
          checked={checked}
          disabled={!onChange || disabled}
          onCheckedChange={(on) => onChange?.(on)}
          {...data}
        />
      </label>
    </RowItem>
  )
}

export function ValueRow({
  label,
  description,
  value,
  control,
  onChoose,
  href,
  more,
  Icon,
  data,
}: ValueRowProps) {
  const opens = onChoose !== undefined || href !== undefined
  return (
    <RowItem
      as={href !== undefined ? "link" : onChoose ? "button" : "div"}
      href={href}
      onClick={onChoose}
      Icon={Icon}
      more={more}
      data={data}
    >
      <Label label={label} description={description} />
      <End>
        {control ?? (
          <span
            className={cn(
              "min-w-0 truncate",
              !opens && "select-text [-webkit-user-select:text]"
            )}
          >
            {value}
          </span>
        )}
        {opens && !more && <Chevron />}
      </End>
    </RowItem>
  )
}

/** A choice between a few values. One accessible select on every screen size. */
export function PickRow<V extends string>({
  label,
  description,
  options,
  value,
  placeholder,
  onPick,
  data,
  pending,
}: PickRowProps<V>) {
  const id = useId()
  const popup = usePopup()
  // Another person's change can replace the value under an open list.
  const [openedAt, setOpenedAt] = useState(value)
  useLayoutEffect(() => {
    if (popup.open && (pending || openedAt !== value)) popup.onOpenChange(false)
  }, [popup, pending, openedAt, value])
  const chosen = options.find((option) => option.value === value)
  if (!onPick)
    return (
      <ValueRow
        label={label}
        description={description}
        value={chosen?.label ?? placeholder ?? ""}
        {...(data ? { data } : {})}
      />
    )
  return (
    <RowItem as="div">
      <label
        htmlFor={id}
        className="flex min-w-0 flex-1 cursor-pointer items-center"
      >
        <Label
          id={`${id}-label`}
          descriptionId={`${id}-description`}
          label={label}
          description={description}
        />
      </label>
      <Select
        items={options}
        value={chosen ? value : null}
        open={popup.open}
        readOnly={pending ?? false}
        onOpenChange={(open) => {
          if (open) setOpenedAt(value)
          popup.onOpenChange(open)
        }}
        onValueChange={(next, details) => {
          // Base UI also reports a reset when a selected option disappears.
          if (popup.open && details.reason !== "item-press") return
          if (!pending && next !== null && next !== value) onPick(next as V)
        }}
      >
        <SelectTrigger
          id={id}
          aria-labelledby={`${id}-label ${id}-value`}
          aria-describedby={
            description === undefined ? undefined : `${id}-description`
          }
          className="max-w-[55%]"
          {...data}
        >
          <SelectValue id={`${id}-value`}>
            {/* An empty value is a real choice here, such as "browser language". */}
            {() => chosen?.label ?? placeholder ?? ""}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              data-pick-option={option.value}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </RowItem>
  )
}

export function InputRow({
  label,
  description,
  value,
  onChange,
  onSubmit,
  placeholder,
  secret = false,
  autoFocus = false,
  end,
  data,
}: InputRowProps) {
  const id = useId()
  return (
    <RowItem as="div" className="flex-wrap gap-y-1.5">
      <label
        htmlFor={id}
        className={cn(
          "flex min-w-32 flex-1 cursor-text",
          // Words that explain a field need the row's width.
          description !== undefined && "basis-full"
        )}
      >
        <Label
          label={label}
          description={description}
          descriptionId={`${id}-description`}
        />
      </label>
      <span className="flex min-w-0 flex-[1.6_1_13rem] items-center gap-1.5">
        <Input
          id={id}
          type={secret ? "password" : "text"}
          autoComplete="off"
          autoFocus={autoFocus}
          aria-describedby={
            description === undefined ? undefined : `${id}-description`
          }
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing)
              onSubmit?.()
          }}
          className="pointer-coarse:h-10"
          {...data}
        />
        {end}
      </span>
    </RowItem>
  )
}

export function TextRow({ text, empty, onChoose, whole, data }: TextRowProps) {
  return (
    <RowItem as={onChoose ? "button" : "div"} onClick={onChoose} data={data}>
      <span
        className={cn(
          "min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]",
          whole ? "whitespace-pre-line" : "line-clamp-2",
          (!text || !whole) && "text-muted-foreground",
          !onChoose && "select-text [-webkit-user-select:text]"
        )}
      >
        {text === "" ? empty : text}
      </span>
      {onChoose && (
        <End>
          <Chevron />
        </End>
      )}
    </RowItem>
  )
}

export function ActionRow({
  label,
  Icon,
  onChoose,
  href,
  danger,
  plain,
  disabled,
  data,
}: ActionRowProps) {
  return (
    <RowItem
      as={href === undefined ? "button" : "link"}
      href={href}
      onClick={onChoose}
      disabled={disabled}
      Icon={Icon}
      data={{
        "data-tone": danger ? "danger" : plain ? "plain" : "action",
        ...data,
      }}
      className={
        danger
          ? "text-destructive [&_span]:text-destructive"
          : plain
            ? undefined
            : "font-medium"
      }
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
      {href !== undefined && (
        <End>
          <Chevron />
        </End>
      )}
    </RowItem>
  )
}

export function ChoiceRow({
  Icon,
  name,
  description,
  end,
  onChoose,
  href,
  current,
  depth,
  disabled,
  more,
  data,
}: ChoiceRowProps) {
  return (
    <RowItem
      as={href === undefined ? "button" : "link"}
      href={href}
      onClick={onChoose}
      disabled={disabled}
      current={current}
      depth={depth}
      Icon={Icon}
      more={more}
      data={data}
    >
      <Label label={name} description={description} />
      {end !== undefined && end !== null && <End>{end}</End>}
    </RowItem>
  )
}

/** A row that opens the rows its owner draws below it. */
export function FoldRow({
  label,
  description,
  count,
  open,
  onToggle,
  Icon,
  data,
}: {
  label: ReactNode
  description?: ReactNode
  count: number | undefined
  open: boolean
  onToggle: () => void
  Icon?: ComponentType
  data?: RowData
}) {
  return (
    <RowItem
      as="button"
      onClick={onToggle}
      Icon={Icon}
      data={data}
      expanded={open}
    >
      <Label label={label} description={description} />
      <End>
        {!open && count}
        <ChevronDownIcon
          aria-hidden="true"
          className={cn("transition-transform", open && "rotate-180")}
        />
      </End>
    </RowItem>
  )
}

/** A row with an action of its own beside its press, such as Revoke. */
export function ActRow({
  label,
  description,
  onChoose,
  act,
  Icon,
  data,
}: {
  label: ReactNode
  description: ReactNode
  onChoose: () => void
  act: More & { readonly Icon: ComponentType }
  Icon?: ComponentType
  data?: RowData
}) {
  return (
    <RowItem as="button" onClick={onChoose} Icon={Icon} more={act} data={data}>
      <Label label={label} description={description} />
    </RowItem>
  )
}

export function SearchField({
  placeholder,
  value,
  onChange,
  autoFocus = true,
  clearLabel,
  data,
}: SearchFieldProps) {
  const narrow = useNarrowViewport()
  const input = useRef<HTMLInputElement>(null)
  const clear = () => {
    onChange("")
    input.current?.focus()
  }
  return (
    <div
      data-smith-ui=""
      className="relative flex w-full min-w-0 items-center self-stretch p-0.5"
    >
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute start-3 size-3.5 text-muted-foreground"
      />
      <Input
        ref={input}
        type="search"
        aria-label={placeholder}
        // On a phone the keyboard would cover the list this field filters.
        autoFocus={autoFocus && !narrow}
        maxLength={200}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            clearLabel === undefined ||
            event.key !== "Escape" ||
            value === "" ||
            event.nativeEvent.isComposing
          )
            return
          event.preventDefault()
          event.stopPropagation()
          clear()
        }}
        className="ps-8 pe-8 pointer-coarse:h-10 [&::-webkit-search-cancel-button]:hidden"
        {...data}
      />
      {clearLabel !== undefined && value !== "" && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={clearLabel}
          onClick={clear}
          className="absolute end-2"
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}

export function ErrorLine({ text }: { readonly text?: string }) {
  if (text === undefined) return null
  return (
    <p
      data-smith-ui=""
      data-error-line=""
      role="alert"
      className="m-0 py-2 font-sans text-[0.8125rem] leading-5 [overflow-wrap:anywhere] text-destructive"
    >
      {text}
    </p>
  )
}
