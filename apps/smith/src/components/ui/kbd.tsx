import * as React from "react"
import {
  ArrowBigUpIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronUpIcon,
  CommandIcon,
  OptionIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"

import {
  formatShortcutText,
  kbdUsesSymbols,
  tokenizeShortcut,
  type ShortcutArrow,
  type ShortcutModifier,
} from "./kbd-format"

function ShortcutModifierIcon({ modifier }: { modifier: ShortcutModifier }) {
  const className = "size-[10px] shrink-0 stroke-[2.4]"

  if (modifier === "shift") {
    return <ArrowBigUpIcon aria-hidden="true" className={className} />
  }

  if (modifier === "control") {
    return <ChevronUpIcon aria-hidden="true" className={className} />
  }

  if (modifier === "command") {
    return <CommandIcon aria-hidden="true" className={className} />
  }

  return <OptionIcon aria-hidden="true" className={className} />
}

function ShortcutArrowIcon({ arrow }: { arrow: ShortcutArrow }) {
  const className = "size-[10px] shrink-0 stroke-[2.4]"

  if (arrow === "up") {
    return <ArrowUpIcon aria-hidden="true" className={className} />
  }

  if (arrow === "down") {
    return <ArrowDownIcon aria-hidden="true" className={className} />
  }

  if (arrow === "left") {
    return <ArrowLeftIcon aria-hidden="true" className={className} />
  }

  return <ArrowRightIcon aria-hidden="true" className={className} />
}

function ShortcutText({ value }: { value: string }) {
  // Off macOS, the modifiers are words: "Alt+Shift+1".
  if (!kbdUsesSymbols) {
    const text = formatShortcutText(value, false)
    return text ? <span>{text}</span> : null
  }

  const tokens = tokenizeShortcut(value)

  if (tokens.length === 0) return null

  // A shortcut can repeat a token, for example "Esc Esc", so the keys hold
  // the position. The list is fixed for one value.
  return tokens.map((token, index) => {
    if (token.type === "modifier") {
      return (
        <React.Fragment key={`${index}-modifier-${token.modifier}`}>
          <ShortcutModifierIcon modifier={token.modifier} />
          <span className="sr-only">{token.label}</span>
        </React.Fragment>
      )
    }

    if (token.type === "arrow") {
      return (
        <React.Fragment key={`${index}-arrow-${token.arrow}`}>
          <ShortcutArrowIcon arrow={token.arrow} />
          <span className="sr-only">{token.label}</span>
        </React.Fragment>
      )
    }

    if (token.type === "separator") {
      return (
        <span
          key={`${index}-separator-${token.value}`}
          aria-hidden="true"
          className="mx-0.5"
        >
          {token.value}
        </span>
      )
    }

    return <span key={`${index}-text-${token.value}`}>{token.value}</span>
  })
}

function KeyboardShortcutContent({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 align-middle leading-none",
        className
      )}
    >
      {React.Children.map(children, (child) => {
        if (typeof child === "string" || typeof child === "number") {
          return <ShortcutText value={String(child)} />
        }

        return child
      })}
    </span>
  )
}

function Kbd({ className, children, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground in-data-[slot=tooltip-content]:border-transparent in-data-[slot=tooltip-content]:bg-tooltip-foreground/20 in-data-[slot=tooltip-content]:text-tooltip-foreground data-[active=true]:border-primary/40 data-[active=true]:bg-primary data-[active=true]:text-primary-foreground dark:in-data-[slot=tooltip-content]:bg-tooltip-foreground/10",
        className
      )}
      {...props}
    >
      <KeyboardShortcutContent>{children}</KeyboardShortcutContent>
    </kbd>
  )
}

export { Kbd, KeyboardShortcutContent }
