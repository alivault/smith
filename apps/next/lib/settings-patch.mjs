import { buildSync } from "esbuild"
import { fileURLToPath } from "node:url"

// Three narrow seams for Smith's settings, each removable once Roam offers them:
//
// 1. Share more of the page's own Base UI. Roam's app.ts says a further part is
//    added there and never bundled by a plugin: a second copy has its own React
//    contexts, so nested popups and focus traps stop seeing each other.
// 2. Let a component token draw the personal settings dialog and a few bodies
//    that Roam keeps private. Their data, checks and actions stay upstream's.
// 3. Give Roam's own plugins Smith's buttons, fields and switches when they ask
//    Elanor for one, and draw every settings row through the replaceable tokens.
//    The same goes for menus, popovers, the command menu, tooltips and icons.
export const parts = {
  AlertDialog: "alert-dialog",
  Checkbox: "checkbox",
  Dialog: "dialog",
  Drawer: "drawer",
  Menu: "menu",
  Select: "select",
  Switch: "switch",
  Toast: "toast",
}

/** Smith's controls for the page's shared Elanor module, as one script. */
export function controls() {
  const result = buildSync({
    entryPoints: [
      fileURLToPath(
        new URL("../plugins/smith/elanor/index.tsx", import.meta.url)
      ),
    ],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    jsx: "automatic",
    external: ["react", "react-dom", "@base-ui/react/*"],
    minify: true,
    legalComments: "inline",
    metafile: true,
  })
  for (const { imports } of Object.values(result.metafile.outputs))
    for (const { path } of imports)
      if (!/^(react|react\/jsx-runtime|@base-ui\/react\/[a-z-]+)$/.test(path))
        throw new Error(`Unexpected Smith control dependency: ${path}`)
  return result.outputFiles[0].text
}

export function patchSettings(patch) {
  const names = Object.entries(parts)
  const last = "@base-ui/react/tooltip"
  patch("dist/main.js", [
    [
      `"${last}"]}}`,
      `${[last, ...names.map(([, part]) => `@base-ui/react/${part}`)]
        .map((name) => JSON.stringify(name))
        .join(",")}]}}`,
    ],
  ])
  patch("dist/src/app.js", [
    [
      `"${last}",`,
      `"${last}", ${names.map(([, part]) => `"@base-ui/react/${part}",`).join(" ")}`,
    ],
  ])
  const imported = `import * as BaseUiTooltip from "${last}";`
  const listed = `"${last}": BaseUiTooltip,`
  const elanor = '"@earendil-works/elanor-react": Elanor,'
  patch("dist/src/web/web-modules.js", [
    [
      imported,
      `${imported}\n${names
        .map(
          ([name, part]) =>
            `import * as BaseUi${name} from "@base-ui/react/${part}";`
        )
        .join(
          "\n"
        )}\nimport { withSmith, withSmithWeb } from "./smith-controls.js";`,
    ],
    [elanor, elanor.replace("Elanor,", "withSmith(Elanor),")],
    [
      '"@earendil-works/pi-roam/v1/web": v1web,',
      '"@earendil-works/pi-roam/v1/web": withSmithWeb(v1web),',
    ],
    [
      listed,
      `${listed}\n${names
        .map(([name, part]) => `    "@base-ui/react/${part}": BaseUi${name},`)
        .join("\n")}`,
    ],
  ])

  // Before anything is typed the command menu is one long list. Ours has a
  // heading for each subject. Order, keys and picks stay the host's.
  const menu = "plugins/commands/menu.tsx"
  const list = `<CommandGroupPart title={messages.message("commands")}>
			{offered.map((each) => (
				<CommandRow key={each.handled.command} offered={each} />
			))}
		</CommandGroupPart>`
  patch(menu, [
    [
      list,
      `<SearchDialog.SmithCommands
			rows={offered.map((each) => ({
				id: each.handled.command,
				row: <CommandRow key={each.handled.command} offered={each} />,
			}))}
		/>`,
    ],
  ])

  const me = "plugins/chrome/me-modal-route.tsx"
  const body = "/** A plugin's section the page doesn't know:"
  patch(me, [
    [
      body,
      `/** Smith: the dialog's frame and its own sections, as tokens. */
const smithChrome = plugin("pi.chrome");
export const SmithSettings = smithChrome.component<ModalRouteProps<MeRoute>>("smith-settings");
type SmithOwn = Exclude<Listed["kind"], "section">;
export const SmithSettingsBody = smithChrome.component<{
	readonly section: SmithOwn;
	readonly route: ViewRoute<MeRoute>;
	readonly heading: RefObject<HTMLHeadingElement | null>;
}>("smith-settings-body");
export function SmithSettingsBodyPart({ section, route, heading }: { readonly section: SmithOwn; readonly route: ViewRoute<MeRoute>; readonly heading: RefObject<HTMLHeadingElement | null> }) {
	return <Body heading={heading} listed={{ kind: section, key: section, title: "", Icon: SettingsIcon }} route={route} />;
}
export const SmithSignOut = smithChrome.component<{
	readonly children: (action: { readonly run: () => void; readonly pending: boolean; readonly error: string | undefined }) => ReactNode;
}>("smith-sign-out");
export function SmithSignOutPart({ children }: { readonly children: (action: { readonly run: () => void; readonly pending: boolean; readonly error: string | undefined }) => ReactNode }) {
	const action = useAction();
	if (!useSignOutOffered()) return null;
	return children({ run: () => void action.run(signingOut), pending: action.pending, error: action.error });
}

${body}`,
    ],
    ["\tPersonIcon,\n\tRowHeading,", "\tPersonIcon,\n\tplugin,\n\tRowHeading,"],
  ])
  const imports = 'import { MeModalRoutePart } from "./me-modal-route.tsx";'
  const component = "componentOf(PersonInitial, PersonInitialPart),"
  patch("plugins/chrome/web.tsx", [
    [
      imports,
      'import { MeModalRoutePart, SmithSettings, SmithSettingsBody, SmithSettingsBodyPart, SmithSignOut, SmithSignOutPart } from "./me-modal-route.tsx";',
    ],
    [
      component,
      `${component}
		componentOf(SmithSettings, MeModalRoutePart),
		componentOf(SmithSettingsBody, SmithSettingsBodyPart),
		componentOf(SmithSignOut, SmithSignOutPart),`,
    ],
    ["component: MeModalRoutePart,", "component: SmithSettings,"],
  ])

  const place = "/** The plugins' `PiSettings` rows of `slot`, in order. */"
  patch("plugins/things/workspace-settings.tsx", [
    [
      place,
      `/** Smith: a place's own controls, or the owner's lists of everyone, without the rest of the face. */
export const SmithPlace = plugin("pi.things").component<{ readonly workspace: WorkspaceId; readonly part: "general" | "people" }>("smith-place");
export function SmithPlacePart({ workspace, part }: { readonly workspace: WorkspaceId; readonly part: "general" | "people" }) {
	const names = useNames();
	const located = useLocate({ kind: "workspace", workspace });
	const parent = located.kind === "ready" ? located.path.at(-2) : undefined;
	if (part === "people")
		return (
			<RowList data={{ "data-things-this-pi": "" }}>
				<AllPeopleRow />
				<AllGroupsRow pi={workspace} />
				<AllLinksRow pi={workspace} />
			</RowList>
		);
	return (
		<>
			<InheritThings parent={parent === undefined ? undefined : names.place(parent.kind, parent.name)} workspace={workspace} />
			<Manage offered={SMITH_OFFERED} workspace={workspace} />
		</>
	);
}
const SMITH_OFFERED = ["opensWith"] as const;

${place}`,
    ],
    ["\ttype PiSetting,\n", "\tplugin,\n\ttype PiSetting,\n"],
  ])
  const placed =
    'import { HereRowsView, WorkspaceSettingsPaneView } from "./workspace-settings.tsx";'
  const paneOf =
    "componentOf(WorkspaceSettingsPane, WorkspaceSettingsPaneView),"
  patch("plugins/things/web.tsx", [
    [
      placed,
      'import { HereRowsView, SmithPlace, SmithPlacePart, WorkspaceSettingsPaneView } from "./workspace-settings.tsx";',
    ],
    [paneOf, `${paneOf}\n\t\tcomponentOf(SmithPlace, SmithPlacePart),`],
  ])

  // An inherited item starts with three cards and a note about them. Say where
  // it comes from once, with what a person may do about it.
  const pane = "plugins/things/thing-settings.tsx"
  const wrapped = `\t\t\t<ErrorLine text={action.error} />\n\t\t\t{overriding ? (`
  patch(pane, [
    [
      "\t\t\t{overrideLine ? (\n",
      `\t\t\t<SmithFrom
				from={row.from}
				hidden={row.hidden}
				kind={row.kind}
				onHide={hide === undefined || action.pending ? undefined : (hidden) => void action.run((ctx) => hide.hideThing({ thing: row.thing, shown: !hidden }, ctx))}
				onOverride={overrideLine || copies ? () => setOverriding(true) : undefined}
				place={place}
				thing={row.thing}
			>
			{overrideLine ? (\n`,
    ],
    [wrapped, `\t\t\t</SmithFrom>\n${wrapped}`],
    [
      "/** How long a face waits for its parts",
      `/** Smith: an inherited item's lines, the host's own as its children. */
const SmithFrom = plugin("alivault.smith").component<{
	readonly from: WorkspaceId;
	readonly hidden: boolean;
	readonly kind: string;
	readonly onHide: ((hidden: boolean) => void) | undefined;
	readonly onOverride: (() => void) | undefined;
	readonly place: string;
	readonly thing: ThingId;
	readonly children: ReactNode;
}>("inherited");

/** How long a face waits for its parts`,
    ],
    ["\ttype Names,\n", "\ttype Names,\n\tplugin,\n"],
    [
      "import { type ComponentProps, type RefObject,",
      "import { type ComponentProps, type ReactNode, type RefObject,",
    ],
  ])

  // These import the built-in rows directly, past the tokens Smith replaces.
  // Two rows have no token yet: give them one where they are defined.
  const rows = "plugins/things/rows.tsx"
  const act = "export function ActRow({"
  const fold = "export function FoldRow({"
  patch(rows, [
    [act, "export function ActRowPart({"],
    [fold, "export function FoldRowPart({"],
    ["\tMoreHorizIcon,\n", "\tMoreHorizIcon,\n\tplugin,\n"],
    [
      "/** A list of rows. */",
      `/** Smith: the two rows without a token, with one. */
export const ActRow = plugin("pi.things").component<Parameters<typeof ActRowPart>[0]>("smith-act-row");
export const FoldRow = plugin("pi.things").component<Parameters<typeof FoldRowPart>[0]>("smith-fold-row");

/** A list of rows. */`,
    ],
  ])
  const row = "componentOf(RowList, rows.RowList),"
  const web = "@earendil-works/pi-roam/v1/web"
  patch("plugins/things/web.tsx", [
    [
      row,
      `${row}
\t\tcomponentOf(rows.ActRow, rows.ActRowPart),
\t\tcomponentOf(rows.FoldRow, rows.FoldRowPart),`,
    ],
  ])
  for (const [file, names] of [
    ["private-switch", "RowList, SwitchRow"],
    ["opens-with-choice", "PickRow"],
    ["private-choice", "CheckRow"],
  ])
    patch(`plugins/things/${file}.tsx`, [
      [
        `import { ${names} } from "./rows.tsx";`,
        `import { ${names} } from "${web}";`,
      ],
    ])
  patch("plugins/things/add-thing.tsx", [
    [
      'import { ChoiceRow, FoldRow, RowList } from "./rows.tsx";',
      `import { ChoiceRow, RowList } from "${web}";\nimport { FoldRow } from "./rows.tsx";`,
    ],
    // Setting an inherited item here is a change to it, not a new thing.
    [
      't("newIn", info === undefined ? "" : names.place(info.kind, info.name))',
      '(start?.overrides === undefined ? t("newIn", info === undefined ? "" : names.place(info.kind, info.name)) : `Change for ${info === undefined ? "" : names.place(info.kind, info.name)}`)',
    ],
    ['{t("make")}', '{overrides === undefined ? t("make") : "Save"}'],
  ])
}
