/**
 * The one row at the top of each list of the GitHub tab: the section (its
 * menu switches to another one), the search, and what the list adds. While
 * the search is open, its field is in the place of the section.
 */
import * as React from "react"
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

export type GitHubSection = "issues" | "prs" | "actions"

export interface GitHubSections {
  current: GitHubSection
  /** The sections that this server has. */
  all: Array<{ value: GitHubSection; title: string; count?: number }>
  choose: (section: GitHubSection) => void
}

export const GitHubSectionsContext = React.createContext<GitHubSections>({
  current: "issues",
  all: [{ value: "issues", title: "Issues" }],
  choose: () => {},
})

function Count({ value }: { value: number | undefined }) {
  if (!value) return null
  return (
    <span className="font-normal text-muted-foreground tabular-nums">
      {value}
    </span>
  )
}

function SectionMenu({ filtered }: { filtered: boolean }) {
  const { current, all, choose } = React.useContext(GitHubSectionsContext)
  const isMobile = useIsMobile()
  const section = all.find((item) => item.value === current)
  const label = (
    <>
      <span className="truncate">{section?.title}</span>
      {filtered ? null : <Count value={section?.count} />}
    </>
  )
  if (all.length < 2)
    return (
      <span className="flex min-w-0 items-center gap-1.5 px-2 text-sm font-semibold">
        {label}
      </span>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-github-section={current}
            className={cn(
              "min-w-0 px-2 font-semibold text-foreground",
              isMobile && "h-11"
            )}
          />
        }
      >
        {label}
        <ChevronDownIcon
          data-icon="inline-end"
          className="text-muted-foreground"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(value) => choose(value as GitHubSection)}
        >
          {all.map((item) => (
            <DropdownMenuRadioItem
              key={item.value}
              value={item.value}
              closeOnClick
            >
              <span className="flex-1">{item.title}</span>
              <Count value={item.count} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export interface ListSearch {
  /** What it searches, for example "pull requests". */
  what: string
  value: string
  open: boolean
  onChange: (value: string) => void
  onOpenChange: (open: boolean) => void
}

export function GitHubListHeader({
  search,
  loading = false,
  filtered = false,
  children,
}: {
  search?: ListSearch
  loading?: boolean
  /** The list shows only a part, so the number of all is not its number. */
  filtered?: boolean
  /** The buttons of the list. */
  children?: React.ReactNode
}) {
  const isMobile = useIsMobile()
  const searchButton = React.useRef<HTMLButtonElement>(null)
  const close = () => {
    search?.onChange("")
    search?.onOpenChange(false)
    // The button is back after this update.
    window.requestAnimationFrame(() => searchButton.current?.focus())
  }
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-1.5">
      {search?.open ? (
        <InputGroup className={cn("h-8 flex-1", isMobile && "h-10")}>
          <InputGroupAddon>
            {loading ? <Spinner size="xs" /> : <SearchIcon />}
          </InputGroupAddon>
          <InputGroupInput
            data-github-search
            type="search"
            autoFocus
            autoComplete="off"
            // The field has its own button to close it.
            className="[&::-webkit-search-cancel-button]:appearance-none"
            aria-label={`Search ${search.what}`}
            placeholder={`Search ${search.what}`}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return
              event.stopPropagation()
              close()
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label="Close the search"
              onClick={close}
            >
              <XIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      ) : (
        <>
          <SectionMenu filtered={filtered} />
          {loading ? <Spinner size="xs" className="ml-1" /> : null}
          <span className="min-w-0 flex-1" />
          {search ? (
            <TitleTooltip title="Search">
              <Button
                ref={searchButton}
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Search ${search.what}`}
                className={cn(isMobile && "size-11")}
                onClick={() => search.onOpenChange(true)}
              >
                <SearchIcon />
              </Button>
            </TitleTooltip>
          ) : null}
        </>
      )}
      {children}
    </div>
  )
}

/** Back from one item to its list, in a narrow pane. */
export function GitHubBackButton({
  title,
  onClick,
}: {
  title: string
  onClick: () => void
}) {
  const isMobile = useIsMobile()
  return (
    <TitleTooltip title={title}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={title}
        className={cn(isMobile && "size-11")}
        onClick={onClick}
      >
        <ChevronLeftIcon className="size-5" />
      </Button>
    </TitleTooltip>
  )
}
