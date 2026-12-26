// This file patches only the private runtime staged by runtime.mjs. Remove the
// two sections independently when upstream supports a conditional main switch
// and contributions to committed-message actions, respectively.
export function patchConversations(patch) {
  // The public composer footer cannot participate in creating a session. Let
  // the plugin optionally supply the make step; leave handover, draft recovery,
  // privacy, model selection and navigation under the native composer's control.
  const screen = "const asked = where;"
  const create = "const { workspace } = await known.make.makeWorkspace("
  const composer =
    "const { t } = useMessages(messages);\n\t// The places Where offers:"
  const startFooter = "footer={footer}"
  patch("plugins/coding/start-composer.tsx", [
    // The native provider sheet already handles grants, loading and sign-in.
    // Show the existing prompt before the first failed send, not just after.
    ["{askedModel ? (", "{askedModel || models?.length === 0 ? ("],
    [
      "import type { StartComposerProps }",
      `import {plugin as smithWeb} from "@earendil-works/pi-roam/v1/web";
const SmithOptions=smithWeb("alivault.smith").component("start-options");
import type { StartComposerProps }`,
    ],
    [composer, `const smithStart=useRef(undefined);\n\t${composer}`],
    [screen, `${screen}\n\t\tconst smithCreate=smithStart.current;`],
    [
      create,
      `const { workspace } = smithCreate ? await smithCreate(known.model, !!known.private, context) : await known.make.makeWorkspace(`,
    ],
    [
      startFooter,
      "footer={<>{footer}<SmithOptions start={smithStart} where={where} location={shownFolder} /></>}",
    ],
  ])
  for (const path of [
    "plugins/sessions/contract.ts",
    "dist/plugins/sessions/contract.js",
  ]) {
    patch(path, [
      [
        "setMain: method(obj({ conversation: ConversationKey }), nul())",
        "setMain: method(obj({ conversation: ConversationKey, expectedMain: opt(ConversationKey) }), nul())",
      ],
      [
        "export const ROOT_MAIN =",
        "export const SMITH_EXPECTED_MAIN = true;\nexport const ROOT_MAIN =",
      ],
    ])
  }
  // While the agent works, Smith's buttons to steer, queue and stop, all in
  // view. Roam shows Stop or Send, and the rest in a menu of Send. Escape then
  // also stops with something written, as the button says. In chat mode, what
  // is written goes to people, so Send stays, beside Stop.
  // The sidebar always lists what can be opened: documents, boards, widgets.
  // Tools and accounts are in Settings, so there is no switch. Remove once Roam
  // lets a plugin say what its sidebar lists.
  patch("plugins/coding/rail-switches.ts", [
    ["\treturn usePageSlot(Switches);", "\treturn CONTENT;"],
    [
      "/** The person's switch on this device, and its change. */",
      '/** Always the content (lib/conversation-patch.mjs). */\nconst CONTENT: readonly [RailSwitches, (switches: RailSwitches) => void] = [{ things: "content" }, () => {}];\n\n/** The person\'s switch on this device, and its change. */',
    ],
    [
      "/** The person's switch on this device. */\nconst Switches",
      "export const Switches",
    ],
    ['import { usePageSlot } from "@earendil-works/pi-roam/v1/web";\n', ""],
  ])
  // A time in the sidebar says when it was, for its tooltip
  // (plugins/smith/rail/time-tip.tsx). Remove once Roam shows the date itself.
  patch("plugins/sessions/time-ago.ts", [
    [
      'createElement("span", props, minutesAgo',
      'createElement("span", { "data-smith-at": at, ...props } as typeof props, minutesAgo',
    ],
  ])
  // Cmd+B or Ctrl+B shows and hides the sidebar. Roam leaves its two commands
  // without a key; only one of them is there at a time. Remove once a plugin can
  // give another plugin's command a default key.
  patch("plugins/coding/pane-commands.tsx", [
    [
      'title: messages.message("showSidebar"),',
      'title: messages.message("showSidebar"),\n\tkeys: ["mod+b"],',
    ],
    [
      'title: messages.message("hideSidebar"),',
      'title: messages.message("hideSidebar"),\n\tkeys: ["mod+b"],',
    ],
    ["\tcommand(self, HideThings);\n", ""],
    ["\tcommand(self, ShowContent);\n", ""],
    ["\tcommand(self, ShowAllThings);\n", ""],
  ])
  patch("plugins/coding/coding-app.tsx", [
    ['import { RailThingsCommands } from "./pane-commands.tsx";\n', ""],
    ["<RailThingsCommands show={showThings} shown={thingsShown} />", ""],
  ])
  // Times of day as in Smith: "2:05 PM". Remove once Roam lets a person choose.
  const clock = [
    'hour: "2-digit", minute: "2-digit", hourCycle: "h23"',
    'hour: "numeric", minute: "2-digit", hourCycle: "h12"',
  ]
  patch("plugins/transcript/messages.ts", [clock])
  patch("plugins/commands/messages.ts", [clock])
  patch("plugins/transcript/composer.tsx", [
    [
      "/** The slots a composer takes unless",
      `import { plugin as smithWeb, useCommandKeys } from "@earendil-works/pi-roam/v1/web";
const SmithRunning = smithWeb("alivault.smith").component<{
	readonly disabled: boolean;
	readonly sendAs?: ((whenBusy: WhenBusy) => void) | undefined;
	readonly stop: () => void;
	readonly keys: Record<"steer" | "followUp" | "stop", string | null>;
}>("running");
/** The slots a composer takes unless`,
    ],
    [
      "if (stop === undefined || !empty) return;",
      "if (stop === undefined) return;",
    ],
    [
      "\tconst { empty } = Composer.useStatus();\n\tconst isStop",
      "\tconst isStop",
    ],
    [
      "\tif (stop !== undefined && empty) {\n",
      `\tconst smithKeys = { steer: useCommandKeys(Send), followUp: useCommandKeys(Queue), stop: useCommandKeys(Stop) };
	const smithTouch = useTouch();
	const keys = smithTouch ? { steer: null, followUp: null, stop: null } : smithKeys;
	if (stop !== undefined && sendAs !== undefined && other !== "agent")
		return <SmithRunning disabled={disabled} keys={keys} sendAs={sendAs} stop={stop} />;
	if (stop !== undefined && sendAs !== undefined)
		return (
			<>
				<SendMenu disabled={disabled} key="send" other={other} sendAs={sendAs} />
				<SmithRunning disabled keys={keys} stop={stop} />
			</>
		);
	if (stop !== undefined && empty) {
`,
    ],
  ])
  // Three separate figures at the end of the row become one of ours, which also
  // shows where compaction starts and what a subscription still allows. The
  // numbers stay the host's.
  patch("plugins/transcript/session-composer.tsx", [
    [
      "<ConversationFigures model={model} size={size} />",
      "<ConversationFigures choice={choice.chosen} model={model} session={session} size={size} />",
    ],
  ])
  const figures =
    "export function ConversationFigures({\n\tmodel,\n\tsize,\n}: {"
  const last =
    "const cacheTrigger = useRef<HTMLButtonElement>(null);\n\treturn ("
  patch("plugins/transcript/figures.tsx", [
    [
      'import { Popover, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";',
      `import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin as smithWeb, Popover, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
type SmithChoice = { readonly provider: string; readonly model: string } | null | undefined;
const SmithFigures = smithWeb("alivault.smith").component<{
	readonly session: WorkspaceId;
	readonly choice: SmithChoice;
	readonly context: number | undefined;
	readonly size: number | null | undefined;
	readonly last: Usage | undefined;
	readonly spent: Usage | undefined;
	readonly loading: boolean;
}>("figures");`,
    ],
    [
      figures,
      `export function ConversationFigures({\n\tchoice,\n\tmodel,\n\tsession,\n\tsize,\n}: {\n\treadonly choice: SmithChoice;\n\treadonly session: WorkspaceId;`,
    ],
    [
      last,
      `const cacheTrigger = useRef<HTMLButtonElement>(null);
	const smith: boolean = true;
	if (smith)
		return <SmithFigures choice={choice} context={context} last={last} loading={loading} session={session} size={size} spent={spent} />;
	return (`,
    ],
  ])
  // The review shows changes but can't do anything with them. Put our Git bar
  // above it, and read the changes again after it did something.
  const review = "\t\t\t\t<RepositoryReview\n"
  const counted = "const [refreshes, setRefreshes] = useState(0);"
  const elanor =
    'import { Button, IconButton, SegmentedControl, Text, Tooltip } from "@earendil-works/elanor-react";'
  patch("plugins/vcs/changes-pane.tsx", [
    [
      elanor,
      `${elanor}
import { plugin as smithWeb } from "@earendil-works/pi-roam/v1/web";
const SmithGitBar = smithWeb("alivault.smith").component<{ readonly session: SessionId; readonly location: Location }>("git-bar");`,
    ],
    [
      `return (\n${review}`,
      `return (\n\t\t\t\t<>\n\t\t\t\t<SmithGitBar key={\`git\\n\${where.chosen.machine}\\n\${where.chosen.folder}\`} location={where.chosen} session={session} />\n${review}`,
    ],
    [
      "\t\t\t\t\tsession={session}\n\t\t\t\t/>\n\t\t\t);\n\t}",
      "\t\t\t\t\tsession={session}\n\t\t\t\t/>\n\t\t\t\t</>\n\t\t\t);\n\t}",
    ],
    // The bar above says the branch. This row says what it is compared with.
    [
      "<span title={branch}>{branch}</span>\n\t\t\t\t\t{stack.base === null ? null :",
      '{stack.base === null ? <span>{t("noBase")}</span> :',
    ],
    [
      '{t("branchBase", stack.base.name)}',
      "{`Compared with ${stack.base.name}`}",
    ],
    [
      '\t\t\t{stack.base === null ? <Text className={styles.note}>{t("noBase")}</Text> : null}\n',
      "",
    ],
    [
      '\tconst branch = stack.branch === "" ? t("detached") : stack.branch;\n',
      "",
    ],
    [
      counted,
      `${counted}
	useEffect(() => {
		const again = () => setRefreshes((count) => count + 1);
		window.addEventListener("smith-git-changed", again);
		return () => window.removeEventListener("smith-git-changed", again);
	}, []);`,
    ],
  ])
  // A commit in a tab has the review's own diff
  // (plugins/smith/history/commit.tsx), without comments: its line numbers are
  // no buttons. Remove once Roam gives plugins its diff.
  patch("plugins/vcs/diff-lines.tsx", [
    [
      "\tif (number === undefined) return <span",
      `\tif (onSelect === undefined && number !== undefined) return <span className={styles.number}>{number}</span>;
	if (number === undefined) return <span`,
    ],
  ])
  patch("plugins/vcs/web.tsx", [
    [
      'import { CallSplitIcon, CheckRow } from "@earendil-works/pi-roam/v1/web";',
      `import { CallSplitIcon, CheckRow, codeLanguage, Components, componentOf, plugin as webPlugin } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { DiffLines } from "./diff-lines.tsx";
import { parsePatch } from "./patch.ts";
type SmithDiffProps = { readonly text: string; readonly path: string; readonly layout: "unified" | "split" };
const NO_ROWS: ReadonlySet<number> = new Set();
function SmithDiff({ text, path, layout }: SmithDiffProps) {
	const parsed = useMemo(() => parsePatch(text), [text]);
	return <DiffLines language={codeLanguage(path)} layout={layout} onSelect={undefined as never} parsed={parsed} selection={undefined} under={() => null} underRows={NO_ROWS} />;
}`,
    ],
    [
      "\tentryRenderer(self, ReviewComments, ReviewCommentsBody);",
      `\tself.contribute(Components, [componentOf(webPlugin("pi.vcs").component<SmithDiffProps>("smith-diff"), SmithDiff)]);
	entryRenderer(self, ReviewComments, ReviewCommentsBody);`,
    ],
  ])
  // The file view only shows. Its foot gets Edit, which draws over the view,
  // and it reads a file again once an agent or an editor wrote it.
  patch("plugins/files/file-pane.tsx", [
    [
      "<FileView entry={entry} files={held.plain} machine={spot.machine} />",
      "<FileView entry={entry} files={held.plain} machine={spot.machine} session={session} />",
    ],
  ])
  patch("plugins/files/file-view.tsx", [
    [
      'import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";',
      `import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { plugin as smithWeb } from "@earendil-works/pi-roam/v1/web";
import type { SessionId } from "@earendil-works/pi-roam/v1";
const SmithFileEdit = smithWeb("alivault.smith").component<{ readonly session: SessionId; readonly machine: MachineId; readonly path: string; readonly name: string; readonly onWritten: (size: number) => void }>("file-edit");`,
    ],
    ["\tentry,\n}: {", "\tentry: given,\n\tsession,\n}: {"],
    [
      "\treadonly entry: FileEntry;\n}) {\n\tconst showing",
      `\treadonly entry: FileEntry;
	readonly session: SessionId;
}) {
	const [written, setWritten] = useState<{ readonly size: number }>();
	useEffect(() => setWritten(undefined), [given]);
	const entry = useMemo(() => (written === undefined ? given : { ...given, size: written.size }), [given, written]);
	const showing`,
    ],
    [
      "type RefObject, useEffect, useLayoutEffect, useRef, useState }",
      "type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState }",
    ],
    [
      "\t\t\t\t<ViewerMenu showing={showing} />\n",
      `\t\t\t\t<ViewerMenu showing={showing} />
				{showing.viewers.some((each) => each.holds === "text") ? (
					<SmithFileEdit machine={machine} name={entry.name} onWritten={(size) => setWritten({ size })} path={entry.path} session={session} />
				) : null}\n`,
    ],
  ])
  // Until the new text is there, the old stays, and with it the scroll position.
  patch("plugins/files/viewer-load.ts", [
    [
      "\tconst text = useViewerLoad(file, textOf, onStatus);\n",
      `\tconst read = useViewerLoad(file, textOf, onStatus);
	const held = useRef<{ readonly path: string; readonly text: string | null }>(undefined);
	if (read !== undefined) held.current = { path: file.path, text: read };
	const text = read === undefined && held.current?.path === file.path ? held.current.text : read;\n`,
    ],
    [
      'import { useEffect, useEffectEvent, useState } from "react";',
      'import { useEffect, useEffectEvent, useRef, useState } from "react";',
    ],
  ])
  // The chat models of a session, with its providers' sign-in and permission.
  // The host gives plugins only the image and classifier ones beside them.
  patch("plugins/providers/worker.ts", [
    [
      "object.contribute(TypedModels, typedModelAccess(inUse));",
      "object.contribute(TypedModels, Object.assign(typedModelAccess(inUse), { smithModels: () => refreshes }));",
    ],
  ])
  // Each kind of file has its own icon, as in Smith.
  const web = "@earendil-works/pi-roam/v1/web"
  const fileIcon = `import { plugin as smithWeb } from "${web}";
const SmithFileIcon = smithWeb("alivault.smith").component<{ readonly name: string }>("file-icon");`
  const iconFor = 'entry.kind === "symlink" ? LinkIcon : DescriptionIcon}'
  patch("plugins/files/files-rows.tsx", [
    [
      'import type { WorkspaceId } from "@earendil-works/pi-roam/v1";',
      `import type { WorkspaceId } from "@earendil-works/pi-roam/v1";\n${fileIcon}`,
    ],
    [
      iconFor,
      iconFor.replace(
        "DescriptionIcon",
        "() => <SmithFileIcon name={entry.name} />"
      ),
    ],
  ])
  patch("plugins/files/files-tree.tsx", [
    [
      'import type { FileEntry } from "./contract.ts";',
      `import type { FileEntry } from "./contract.ts";\n${fileIcon}`,
    ],
    [
      '{entry.kind === "symlink" ? <LinkIcon /> : undefined}',
      '{entry.kind === "symlink" ? <LinkIcon /> : <SmithFileIcon name={entry.name} />}',
    ],
  ])
  // Smith's model dialog in place of a list under the button.
  patch("plugins/providers/model-picker.tsx", [
    [
      "/** A thinking level (the harness's). */",
      `import { plugin as smithWeb } from "${web}";
const SmithModels = smithWeb("alivault.smith").component<{
	readonly groups: readonly ModelGroup[];
	readonly found: readonly ListedModel[];
	readonly searching: boolean;
	readonly offered: boolean;
	readonly selected: ListedModel | null;
	readonly onQuery: (query: string) => void;
	readonly onPick: (model: ListedModel) => void;
	readonly none: { readonly chosen: boolean; readonly pick: () => void } | undefined;
	readonly add: (() => void) | undefined;
	readonly onClose: (picked: boolean) => void;
}>("models");
/** A thinking level (the harness's). */`,
    ],
    ["\tif (!narrow && !open)\n", "\tif (!open)\n"],
    [
      "\t\t\t\t{...root}\n\t\t\t\topen={popup.open}\n",
      "\t\t\t\t{...root}\n\t\t\t\topen={false}\n",
    ],
    [
      '\t\t\t\t\taria-label={t("model")}\n\t\t\t\t\tdata-providers-model-trigger=""',
      '\t\t\t\t\taria-expanded={popup.open}\n\t\t\t\t\taria-haspopup="dialog"\n\t\t\t\t\taria-label={t("model")}\n\t\t\t\t\tdata-providers-model-trigger=""',
    ],
    [
      '\t\t\t\t<SearchableDropdown.Portal>\n\t\t\t\t\t<SearchableDropdown.Positioner>\n\t\t\t\t\t\t<SearchableDropdown.Popup\n\t\t\t\t\t\t\taria-label={t("chooseModel")}\n\t\t\t\t\t\t\tdata-providers-models=""\n\t\t\t\t\t\t\tfinalFocus={focus.finalFocus}\n\t\t\t\t\t\t\tinitialFocus={asTap ? focus.popup : undefined}\n\t\t\t\t\t\t\t// Base UI moves a focus on the popup into the search unless a tap opened it, and no prop tells it an\n\t\t\t\t\t\t\t// open from code counts as one: its escape hatch.\n\t\t\t\t\t\t\tonFocus={asTap ? (event) => event.preventBaseUIHandler() : undefined}\n\t\t\t\t\t\t\tref={focus.popup}\n\t\t\t\t\t\t>\n\t\t\t\t\t\t\t<ModelList {...shown} add={add} />\n\t\t\t\t\t\t</SearchableDropdown.Popup>\n\t\t\t\t\t</SearchableDropdown.Positioner>\n\t\t\t\t</SearchableDropdown.Portal>\n\t\t\t</SearchableDropdown.Root>\n',
      '\t\t\t</SearchableDropdown.Root>\n\t\t\t{popup.open ? (\n\t\t\t\t<SmithModels\n\t\t\t\t\t{...shown}\n\t\t\t\t\tadd={add}\n\t\t\t\t\tonClose={(picked) => {\n\t\t\t\t\t\tpopup.onOpenChange(false);\n\t\t\t\t\t\tfocus.closed(picked ? "item-press" : "escape-key");\n\t\t\t\t\t}}\n\t\t\t\t\tonPick={root.onValueChange}\n\t\t\t\t\tonQuery={root.onInputValueChange}\n\t\t\t\t\tselected={root.value}\n\t\t\t\t/>\n\t\t\t) : null}\n',
    ],
  ])
  // The page asks the browser to go back when a sheet closes, and does nothing
  // else until it is told that this is done. Safari on a phone can leave that
  // unanswered. Every tap that navigates then waited forever: a tab just added
  // could not be chosen, and a sidebar swiped open closed again after a second.
  patch("dist/src/api/v1/web/page-history.js", [
    [
      `const over = () => this.operation(() => {
                    this.#traversing = false;`,
      `let told = false;
                const since = Date.now();
                const asking = setInterval(() => {
                    if (navigation.currentEntry?.key === move.key || Date.now() - since > 400)
                        over();
                }, 50);
                const over = () => this.operation(() => {
                    if (told)
                        return;
                    told = true;
                    clearInterval(asking);
                    this.#traversing = false;`,
    ],
  ])
  // One word for each thinking level, everywhere, and short names in the row
  // the message box, as "Opus 5.5".
  patch("plugins/providers/model-picker.tsx", [
    [
      "function LevelText({ level }: { readonly level: ThinkingLevel }) {",
      `const SMITH_LEVELS: Record<string, string> = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
function LevelText({ level }: { readonly level: ThinkingLevel }) {
	const said = SMITH_LEVELS[level];
	if (said !== undefined) return said;`,
    ],
    [
      "<Dropdown.ItemText>{level}</Dropdown.ItemText>",
      "<Dropdown.ItemText><LevelText level={level} /></Dropdown.ItemText>",
    ],
    [
      "<ModelName>{chosen.model.name}</ModelName>",
      '<ModelName>{variant === "ghost" ? chosen.model.name.replace(/^(?:Claude|Gemini) /, "") : chosen.model.name}</ModelName>',
    ],
  ])
  // agent-thing.ts already passes all checked fields through to the store. Do
  // not weaken the existing Configure gate or subagent ownership invariant.
  patch("plugins/sessions/store.ts", [
    [
      "setMain: method(obj({ agentThing: AgentThingId, conversation: ConversationKey }))",
      "setMain: method(obj({ agentThing: AgentThingId, conversation: ConversationKey, expectedMain: opt(ConversationKey) }))",
    ],
    [
      "setMain: ({ agentThing, conversation }, ctx) =>",
      "setMain: ({ agentThing, conversation, expectedMain }, ctx) =>",
    ],
    [
      "async (tx) => {\n\t\t\t\t\t\t// Main is a top-level conversation:",
      `async (tx, row) => {
            if (expectedMain !== undefined && row.main !== expectedMain) throw new Error("The main conversation changed. Refresh and try again.");
            // Main is a top-level conversation:`,
    ],
  ])
  // Opening a side pane only selects a fork point. Never mutate a session in
  // response to a route, and don't expose the action without the plugin.
  const sender = "const sender = senderOf(author, senders);"
  const footer =
    "footer={entry.kind === ChatEntry.kind ? labels.chat : undefined}"
  // Near the top the list draws rows until the reader's row has moved away from
  // it. WebKit moves that row only after the commit, so a long history was drawn
  // in one commit, past React's limit of nested updates, and the transcript was
  // gone. A few steps a frame, then the list looks again. Remove once upstream
  // bounds it.
  patch("plugins/transcript/list/plain-list.tsx", [
    [
      "} else if (above) {\n\t\t\t\tdrawFrom(s.from - STEP_ROWS);",
      `} else if (above) {
				const drawn = (smithDrawn.current ??= { steps: 0, frame: 0 });
				if (drawn.frame === 0)
					drawn.frame = requestAnimationFrame(() => {
						drawn.frame = 0;
						const full = drawn.steps > 8;
						drawn.steps = 0;
						if (full && scroller.current !== null) again.current?.();
					});
				if (++drawn.steps > 8) return;
				drawFrom(s.from - STEP_ROWS);`,
    ],
    [
      "const again = useRef<() => void>(undefined);",
      `const again = useRef<() => void>(undefined);
	const smithDrawn = useRef<{ steps: number; frame: number }>(undefined);`,
    ],
  ])
  patch("plugins/transcript/rows/user-row.tsx", [
    [
      "import { SenderLine }",
      `import { EditIcon, plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, useSessionSide } from "../contract.web.ts";
const branches = plugin("alivault.smith").sidePart<number | undefined>("branches");
import { SenderLine }`,
    ],
    [
      sender,
      `${sender}
    const side = useSessionSide();
    const parts = useRegistry(SessionParts);
    const editable = side && sender.kind === "reader" && entry.kind !== ChatEntry.kind && !mentions?.length && imagesOf(content).length === 0 && parts?.some(p => p.part === branches.part);`,
    ],
    [
      footer,
      `${footer}
      actions={editable ? [{ key: "edit", label: "Edit on a new branch", icon: <EditIcon />, disabled: false, onPress: () => side.open(branches, entry.id) }] : undefined}`,
    ],
  ])
}
