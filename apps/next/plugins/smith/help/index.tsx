import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  type Command,
  command,
  KeyboardIcon,
  pageHold,
  useCommand,
  useMessages,
  useMessageText,
  useNarrowViewport,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web"
import { MeModalRoute, meRoute } from "@earendil-works/pi-roam/v1/web/chrome"
import {
  CommandGroup,
  CommandItem,
  useCommandMenuQuery,
} from "@earendil-works/pi-roam/v1/web/commands"
import {
  appleDevice,
  bindingsOf,
  Commands,
  KeyRules,
  openModalRoute,
} from "@earendil-works/pi-roam/v1/web/kit"
import { smith } from "../plugin.ts"
import { matches, section, formatKeys } from "./reference.ts"
import styles from "./help.module.css"

const labels = smith.messages(
  {
    en: {
      title: "Smith keyboard shortcuts",
      helpTerm: "Help",
      searchTerm: "Key bindings and hotkeys",
      help: "Getting around",
      smith: "Smith commands",
      workspace: "Projects and agents",
      composer: "Conversation and composer",
      panes: "Panes and tabs",
      desktop: "Panes and tabs · desktop only",
      all: "All keyboard shortcuts…",
      none: "No key",
      empty: "No matching shortcuts. Try a command name or key.",
      intro: "Select a command to edit its shortcuts.",
      touch:
        "With a hardware keyboard, shortcuts depend on focus. On touch screens, use the send button and the pane menu.",
      focus: "A space between shortcuts means press them in order.",
    },
  },
  "shortcut-help"
)
const shortcuts = {
  id: smith.id("keyboard-shortcuts"),
  title: labels.message("title"),
  icon: KeyboardIcon,
  keys: ["mod+/"],
  searchTerms: [labels.message("helpTerm"), labels.message("searchTerm")],
}
export function registerHelp(self: FacetSelf) {
  command(self, shortcuts)
  pageHold(self, HelpCommand)
  return labels.translations
}
function HelpCommand() {
  useCommand(shortcuts, () => ({ page: <Reference /> }))
  return null
}

// Open the same native preferences section as the menu's Change keys… item.
// No preferences are written, no command handlers run, no synthetic events.
function preferences(id?: string) {
  openModalRoute(MeModalRoute, [
    ...meRoute.format({ kind: "section", name: "keys" }),
    ...(id ? [id] : []),
  ])
}
const order = ["help", "smith", "workspace", "composer", "panes"] as const
function Reference() {
  const { t } = useMessages(labels)
  const text = useMessageText()
  const query = useCommandMenuQuery()
  const narrow = useNarrowViewport()
  const commands = useRegistry(Commands)
  const rules = useRegistry(KeyRules)
  const apple = appleDevice()
  // useCommandKeys shows only the first key. Read the dispatcher's own index
  // instead: platform, policy, host and personal overrides, including removal.
  const keys = bindingsOf(commands, rules, apple).byCommand
  const rows: {
    id: string
    title: string
    hint: string
    group: (typeof order)[number]
    bound: boolean
    icon: Command["icon"]
  }[] = []
  for (const [id, { value }] of commands ?? []) {
    const group = section(id, smith.name)
    if (!group) continue
    const title = text(value.title)
    const bound = keys.get(id) ?? []
    const hint = formatKeys(bound, apple) || t("none")
    if (
      matches(query, [
        title,
        t(group),
        hint,
        ...bound.map((key) => key.text),
        ...(value.searchTerms ?? []).map((term) => text(term)),
      ])
    )
      rows.push({
        id,
        title,
        hint,
        group,
        bound: bound.length > 0,
        icon: value.icon,
      })
  }
  rows.sort(
    (a, b) =>
      Number(b.bound) - Number(a.bound) || a.title.localeCompare(b.title)
  )
  return (
    <div className={styles.reference}>
      <p>
        {t("intro")} {narrow ? t("touch") : t("focus")}
      </p>
      {order.map((group) => {
        const choices = rows.filter((row) => row.group === group)
        if (!choices.length) return null
        return (
          <CommandGroup
            title={labels.message(
              group === "panes" && narrow ? "desktop" : group
            )}
            key={group}
          >
            {choices.map((row) => (
              <CommandItem
                key={row.id}
                title={row.title}
                hint={row.hint}
                icon={row.icon}
                onPick={() => preferences(row.id)}
              />
            ))}
          </CommandGroup>
        )
      })}
      {!rows.length && <p role="status">{t("empty")}</p>}
      <CommandItem
        title={t("all")}
        icon={KeyboardIcon}
        onPick={() => preferences()}
      />
    </div>
  )
}
