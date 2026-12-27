import {
  Menu,
  useAction,
  useCommandKeys,
  useMe,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web"
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1"
import { MeModalRoute, Theme } from "@earendil-works/pi-roam/v1/web/chrome"
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit"
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences"
import type { ReactNode } from "react"
import { openGlobal, SignOut } from "../settings/index.tsx"
import { NOTIFICATIONS, openPlaceSettings } from "../settings/open.ts"
import { Button } from "../ui/button.tsx"
import {
  BellIcon,
  ChevronsUpDownIcon,
  KeyboardIcon,
  LaptopIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
  UserIcon,
} from "../ui/icons.ts"
import { Kbd } from "../ui/kbd.tsx"
import { TitleTooltip } from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"

const themes = [
  ["system", "System", MonitorIcon],
  ["light", "Light", SunIcon],
  ["dark", "Dark", MoonIcon],
] as const

function Row({
  icon,
  kbd,
  children,
  onClick,
}: {
  icon: ReactNode
  kbd?: string | null
  children: ReactNode
  onClick: () => void
}) {
  return (
    <Menu.Item
      icon={icon}
      endAdornment={kbd && <Kbd className="pointer-coarse:hidden">{kbd}</Kbd>}
      onClick={onClick}
    >
      {children}
    </Menu.Item>
  )
}

function ThemeRow() {
  const [theme, set] = usePreference(Theme)
  const action = useAction()
  return (
    <div
      role="group"
      aria-label="Theme"
      className="flex h-9 items-center gap-0.5 ps-2 pe-1 text-sm pointer-coarse:h-11"
    >
      <span aria-hidden="true" className="me-auto">
        Theme
      </span>
      {themes.map(([value, label, Icon]) => (
        <Menu.Item
          key={value}
          role="menuitemradio"
          aria-checked={theme === value}
          aria-label={label}
          title={label}
          data-smith-theme={value}
          closeOnClick={false}
          className={cn(
            "size-7 min-h-0 justify-center px-0 pointer-coarse:size-9",
            theme === value && "bg-accent"
          )}
          onClick={() => action.run((ctx) => set(value, ctx))}
        >
          <Icon
            className={cn(
              "mx-auto block size-4",
              theme === value ? "text-foreground" : "text-muted-foreground"
            )}
          />
        </Menu.Item>
      ))}
    </div>
  )
}

/**
 * Who is signed in, over the full width of the sidebar's foot, and what they
 * reach from anywhere. Roam has a link in the top bar for it.
 */
export function ProfileMenu({
  compact,
  settings,
  status,
}: {
  compact: boolean
  /** Whether this person has Settings of the whole installation. */
  settings: boolean
  /** The connection, at the end of the row. */
  status?: ReactNode
}) {
  const me = useMe()
  const name = me?.kind === "person" ? me.name : undefined
  const pi = useWorkspace(PI_WORKSPACE, ["info"])
  const root = pi.kind === "ready" ? pi.held.data.info.workspace : undefined
  const settingsKeys = useCommandKeys(openGlobal)
  const mine = (section: string) => () =>
    openModalRoute(MeModalRoute, [section])
  if (name === undefined && !settings) return null
  const label = name ?? "Menu"
  return (
    <Menu.Root>
      <TitleTooltip title={label} side="right" openWhen={() => compact}>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              size={compact ? "icon" : "default"}
              aria-label={`${label}, menu`}
              data-smith-profile=""
              className={cn(
                "font-normal text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent",
                compact
                  ? "h-9"
                  : "h-9 w-full min-w-0 justify-start gap-2 px-1.5 pointer-coarse:h-11"
              )}
            />
          }
        >
          <span
            aria-hidden="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-[0.625rem] font-semibold text-sidebar-accent-foreground group-hover/button:bg-background in-aria-expanded:bg-background"
          >
            {Array.from(label)[0]?.toUpperCase()}
          </span>
          {!compact && (
            <>
              <span className="min-w-0 flex-1 truncate text-start">
                {label}
              </span>
              {status}
              <ChevronsUpDownIcon
                aria-hidden="true"
                className="size-3.5 text-muted-foreground"
              />
            </>
          )}
        </Menu.Trigger>
      </TitleTooltip>
      <Menu.Portal>
        <Menu.Positioner
          side={compact ? "right" : "top"}
          align={compact ? "end" : "start"}
          sideOffset={compact ? 8 : 4}
        >
          <Menu.Popup
            data-smith-ui=""
            data-smith-profile-menu=""
            className={compact ? "w-60" : "w-(--anchor-width) min-w-56"}
          >
            {settings && (
              <Row
                icon={<SettingsIcon />}
                kbd={settingsKeys}
                onClick={() =>
                  root
                    ? openPlaceSettings({ workspace: root, view: undefined })
                    : openModalRoute(MeModalRoute)
                }
              >
                Settings
              </Row>
            )}
            {name !== undefined && (
              <>
                <Row icon={<UserIcon />} onClick={mine("profile")}>
                  Profile
                </Row>
                <Row icon={<BellIcon />} onClick={mine(NOTIFICATIONS)}>
                  Notifications
                </Row>
                <Row icon={<KeyboardIcon />} onClick={mine("keys")}>
                  Keyboard shortcuts
                </Row>
                <Row icon={<LaptopIcon />} onClick={mine("sign-ins")}>
                  Devices
                </Row>
              </>
            )}
            <Menu.Separator />
            <ThemeRow />
            {name !== undefined && (
              <SignOut>
                {({ run, pending, error }) => (
                  <>
                    <Menu.Separator />
                    {/* It stays open until the page goes, or says why not. */}
                    <Menu.Item
                      icon={<LogOutIcon />}
                      closeOnClick={false}
                      disabled={pending}
                      onClick={run}
                    >
                      {pending ? "Signing out…" : "Sign out"}
                    </Menu.Item>
                    {error && (
                      <p
                        role="alert"
                        className="m-0 px-2 py-1 text-xs text-destructive"
                      >
                        {error}
                      </p>
                    )}
                  </>
                )}
              </SignOut>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
