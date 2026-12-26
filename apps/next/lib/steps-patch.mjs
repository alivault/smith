import { readFileSync } from "node:fs"

/** Smith's own files in Roam's transcript. */
export const added = ["smith-turns.ts", "smith-work.tsx"]
export const scroll = "smith-scroll.ts"
export const hold = "smith-hold.ts"
export const narration = "smith-narration.ts"
const folder = "plugins/transcript/"

// Roam shows a run of steps as one line, and opens it in a pane of its own.
// Here each step is a line that opens in place, and a turn's work becomes one
// line when it is over, "Worked for 4m 3s". Remove once upstream lets a plugin
// draw a run and group the rows of a turn.
export function patchSteps(patch, add) {
  patchThinking(patch, add)
  patchRunning(patch)
  patchBlocks(patch, add)
  for (const name of added)
    add(
      folder + name,
      readFileSync(new URL(`./transcript/${name}`, import.meta.url), "utf8")
    )
  for (const name of ["CallStep", "StreamingCallStep", "NoteStep"])
    patch(folder + "steps-view.tsx", [
      [`\nconst ${name} = memo(`, `\nexport const ${name} = memo(`],
    ])
  patch(folder + "script-detail.tsx", [
    ["\nconst NestedStep = memo(", "\nexport const NestedStep = memo("],
  ])
  patch(folder + "rows/row-view.tsx", [
    [
      'import { ActivityRow, NO_STEPS } from "./activity-row.tsx";',
      `import type { WorkRowOf } from "../smith-turns.ts";
import { WorkCall, WorkRow, WorkSteps, WorkThought } from "../smith-work.tsx";
import { NO_STEPS } from "./activity-row.tsx";`,
    ],
    ['import { StepRow } from "./step-row.tsx";\n', ""],
    ['import { ThoughtRow } from "./thought-row.tsx";\n', ""],
    [
      "<ThoughtRow key={String(row.open)}",
      "<WorkThought key={String(row.open)}",
    ],
    ["\treadonly row: AnyRow;", "\treadonly row: AnyRow | WorkRowOf;"],
    [
      "\tswitch (row.kind) {",
      `\tswitch (row.kind) {
		case "work":
			return <WorkRow row={row} />;`,
    ],
    [
      "<ActivityRow line={row.key} steps={row.steps}",
      "<WorkSteps line={row.key} steps={row.steps}",
    ],
    [
      "<ActivityRow line={row.key} steps={NO_STEPS}",
      "<WorkSteps line={row.key} steps={NO_STEPS}",
    ],
    ["<StepRow call={row.call} />", "<WorkCall call={row.call} />"],
  ])
  patch(folder + "rows/call-row.tsx", [
    [
      'import { CallLine } from "./step-row.tsx";',
      'import { WorkCall } from "../smith-work.tsx";',
    ],
    [
      `<CallLine
					card={card}
					call={tool}
					failure={status === "error" ? card?.failure?.(tool) : undefined}
					step={call.toolCall}
				/>`,
      "<WorkCall call={call} />",
    ],
  ])
  patch(folder + "rows/nested-row.tsx", [
    [
      'import { CallLine } from "./step-row.tsx";',
      'import { WorkNested } from "../smith-work.tsx";',
    ],
    [
      "<CallLine card={card} call={call} failure={undefined} step={script} />",
      "<WorkNested call={call} />",
    ],
  ])
  // At "Every step" everything stays in view.
  patch(folder + "transcript-view.tsx", [
    [
      'import { SendersContext, useSenders } from "./senders.ts";',
      `import { SendersContext, useSenders } from "./senders.ts";
import { type RunKeys, smithTurns, steadyRuns, type WorkRowOf } from "./smith-turns.ts";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
const smithInput = (entry: Parameters<typeof inputAuthor>[0]) => inputAuthor(entry) !== undefined;`,
    ],
    [
      "const rows = useMemo<readonly AnyRow[]>(() => {",
      `const smithKept = useRef(new Map<string, WorkRowOf>());
	const smithRuns = useRef<RunKeys>(new Map());
	const smithOpen = useRef(new Set<string>());
	const [smithAway, setSmithAway] = useState(false);
	const rows = useMemo<readonly (AnyRow | WorkRowOf)[]>(() => {`,
    ],
    [
      "return handed.length === 0 ? shown : [...shown, ...handed.map(handedRow)];\n\t}, [committed, index, line, current, tail, handed]);",
      `const smith = detail === 4 ? shown : steadyRuns(smithTurns(shown, busy, revealEntry, smithInput, smithKept.current, smithOpen.current, smithAway), smithRuns.current);
		return handed.length === 0 ? smith : [...smith, ...handed.map(handedRow)];
	}, [committed, index, line, current, tail, handed, detail, busy, revealEntry, smithAway]);`,
    ],
    [
      "useCallback((row: AnyRow, visit: object | undefined)",
      "useCallback((row: AnyRow | WorkRowOf, visit: object | undefined)",
    ],
    [
      "anchorOf={scrollAnchor}",
      "smithAway={setSmithAway}\n\t\t\t\t\tanchorOf={scrollAnchor as (row: AnyRow | WorkRowOf) => string}",
    ],
    [
      "anchorAliasOf={scrollAnchorAlias}",
      "anchorAliasOf={scrollAnchorAlias as (row: AnyRow | WorkRowOf) => string | undefined}",
    ],
  ])
  // A run keeps its row as earlier pages arrive (steadyRuns), so the browser may
  // hold on to it, also right after the edge.
  patch(folder + "list/plain-list.module.css", [
    [
      '.row[data-row-key="edge"] + .row:is([data-row-key^="act:"], [data-row-key^="cmp:"]),\n.row[data-row-key^="gap:"] + .row:is([data-row-key^="act:"], [data-row-key^="cmp:"]) {',
      '.row[data-row-key="edge"] + .row[data-row-key^="cmp:"],\n.row[data-row-key^="gap:"] + .row[data-row-key^="cmp:"] {',
    ],
  ])
  // Rows and steps that come above move nothing in view. Remove once Safari's
  // scroll anchoring holds on inside a run.
  add(
    folder + "list/" + hold,
    readFileSync(new URL(`./transcript/${hold}`, import.meta.url), "utf8")
  )
  patch(folder + "list/plain-list.tsx", [
    [
      'import { RowsAbove } from "./rows-above.ts";',
      `import { RowsAbove } from "./rows-above.ts";\nimport { SmithHold } from "./${hold}";`,
    ],
    [
      "\t/** The row's identity for scroll restoration,",
      "\t/** Told when the reader leaves the end, and when the list is back at it. */\n\treadonly smithAway: (away: boolean) => void;\n\t/** The row's identity for scroll restoration,",
    ],
    [
      "\t\ts.owner = owner;\n",
      '\t\ts.owner = owner;\n\t\tif (owner.kind === "end" || owner.kind === "place") latest.current.smithAway(owner.kind === "place");\n',
    ],
    [
      "\t/** The fallback reads the reader's first visible rows (at rest",
      `\tconst smithReading = useCallback(() => {
		const s = state.current;
		if (s.fallback || s.hidden || s.owner.kind !== "place" || scroller.current === null || content.current === null) return undefined;
		return [scroller.current, content.current] as const;
	}, []);
	const smithMoves = useCallback((by: number) => {
		const element = scroller.current;
		if (element === null) return;
		const top = Math.max(startTop(element), Math.min(element.scrollTop + by, endTop(element)));
		state.current.programmatic = top;
		state.current.lastTop = top;
	}, []);

	/** The fallback reads the reader's first visible rows (at rest`,
    ],
    [
      '\t\t\t<div className={styles.fade} aria-hidden="true" />',
      `\t\t\t<SmithHold rows={rows} start={start} reading={smithReading} moves={smithMoves} />
			<div className={styles.fade} aria-hidden="true" />`,
    ],
  ])
  // What the reader opens stays under the pointer. At its end the list would
  // hold the end instead, and push it up. It follows the end again when that is
  // still in view once the fold has moved.
  patch(folder + "list/plain-list.tsx", [
    [
      'if (s.owner.kind === "end") pin();\n\t\t\t\telse keepRow();\n\t\t\t}\n',
      `if (s.owner.kind === "place" && !gestured() && element.scrollHeight - element.clientHeight <= AT_END) own(END);
				if (s.owner.kind === "end") pin();
				else keepRow();
			}
`,
    ],
    [
      "[check, keepRow, turn, own, pin, seek, steer],",
      "[check, gestured, keepRow, turn, own, pin, seek, steer],",
    ],
    [
      "const atEnd = () => fromEnd(element) <= AT_END;",
      `const atEnd = () => fromEnd(element) <= AT_END;
			let smithFold: ReturnType<typeof setTimeout> | undefined;
			const smithPress = (event: MouseEvent) => {
				if (s.owner.kind !== "end" || !(event.target as Element).closest?.("[data-smith-steps] button[aria-expanded], [data-smith-work-trigger]")) return;
				own(PLACE);
				readKept();
				clearTimeout(smithFold);
				smithFold = setTimeout(() => {
					if (s.owner.kind === "place" && atEnd()) own(END);
				}, 350);
			};
			element.addEventListener("click", smithPress, true);`,
    ],
    [
      "\t\t\t\tstopNear?.();\n\t\t\t\tunlisten();",
      `\t\t\t\tclearTimeout(smithFold);
				element.removeEventListener("click", smithPress, true);
				stopNear?.();
				unlisten();`,
    ],
    [
      "[observer, settled, own, afterLayout, readerTakes, near]",
      "[observer, settled, own, afterLayout, readerTakes, near, readKept]",
    ],
  ])
}

// How long the model thought, or wrote a call, is kept with its message, as [part, start, end],
// beside the `durationMs` of the whole. Remove once pi-ai times its parts. And
// text that came as thinking reaches the page as text; remove once pi-ai does
// that.
function patchThinking(patch, add) {
  patch("dist/worker.js", [
    [
      "changes=new PartialChanges,flush=()=>{",
      `changes=new PartialChanges,smithTimes=[],smithTimed=(event2)=>{
if(event2.type==="thinking_start"||event2.type==="toolcall_start")smithTimes.push([event2.contentIndex,Date.now()]);
else if(event2.type==="thinking_end"||event2.type==="toolcall_end"){let time=smithTimes.find(each2=>each2[0]===event2.contentIndex&&each2.length===2);time&&time.push(Date.now())}
},flush=()=>{`,
    ],
    [
      "taken=changes.take(message);try{",
      "taken=changes.take(message);smithTimes.length>0&&(message.thinkingTimes=smithTimes.map(each2=>[...each2]));try{",
    ],
    [
      "||(changes.observe(event2),pending=event2.partial,",
      "||(changes.observe(event2),smithTimed(event2),pending=event2.partial,",
    ],
    [
      "return await events.result()}finally{stopped2=!0,",
      `let smithResult=await events.result();if(smithTimes.length>0){for(let time of smithTimes)time.length===2&&time.push(Date.now());smithResult.thinkingTimes=smithTimes}return smithResult}finally{stopped2=!0,`,
    ],
  ])
  const folder = "plugins/sessions/"
  add(
    folder + narration,
    readFileSync(new URL(`./transcript/${narration}`, import.meta.url), "utf8")
  )
  patch(folder + "image-references.ts", [
    [
      "\tconst model = emptied === 0 ? entry.model : withoutExpansions(entry.model, emptied);",
      "\tconst model = narrated(emptied === 0 ? entry.model : withoutExpansions(entry.model, emptied));",
    ],
    [
      "if (!images && emptied === 0 && entry.edits === undefined)",
      "if (!images && model === entry.model && entry.edits === undefined)",
    ],
    [
      'import { imageSize } from "./image-size.ts";',
      `import { imageSize } from "./image-size.ts";\nimport { narrated } from "./${narration}";`,
    ],
  ])
}

// A call that runs shows for how long. Durable keeps no start time where the
// page can read it. Remove once its live state has one and Roam shows it.
function patchRunning(patch) {
  const started = "found2.slot.smithStarted??=Date.now()"
  patch("dist/worker.js", [
    [
      'found2.slot.status="running",found2.kind==="nested"',
      `found2.slot.status="running",${started},found2.kind==="nested"`,
    ],
    [
      '(found2.slot.status="running"),found2?.kind',
      `(found2.slot.status="running",${started}),found2?.kind`,
    ],
  ])
  const since = (indent) =>
    `${indent}...((status === "running" || status === "parked") && (slot as { smithStarted?: number } | undefined)?.smithStarted !== undefined ? { smithStarted: (slot as { smithStarted?: number }).smithStarted! } : {}),\n`
  patch(folder + "cards.ts", [
    [
      '\t\t\toutput: slot?.output ?? "",\n',
      `\t\t\toutput: slot?.output ?? "",\n${since("\t\t\t")}`,
    ],
    [
      '\t\tdepth: slot.callId.split("/").length - 1,\n',
      `\t\tdepth: slot.callId.split("/").length - 1,\n${since("\t\t")}`,
    ],
  ])
  patch(folder + "contract.web.ts", [
    [
      "\t/** Its slot sleeps: a hook's `sleep`, a durable wait. */",
      "\t/** Since when it runs, while it does. */\n\treadonly smithStarted?: number;\n\t/** Its slot sleeps: a hook's `sleep`, a durable wait. */",
    ],
    [
      "\t/** Live `details()` while its script runs",
      "\t/** Since when it runs, while it does. */\n\treadonly smithStarted?: number;\n\t/** Live `details()` while its script runs",
    ],
  ])
  // Before that the model writes the call, which can take longer than the run.
  patch(folder + "contract.web.ts", [
    [
      "export type CardCall = {",
      "export type CardCall = {\n\t/** The model still writes it. */\n\treadonly smithWriting?: true;",
    ],
  ])
  patch(folder + "steps-view.tsx", [
    [
      "\tconst cards = useRegistry(ToolCards);\n\tconst calls = useMemo(() => {",
      `\t// The worker keeps when each part began (patchThinking).
	const since = useLiveSelection("answer", (answer) => {
		if (answer?.timestamp !== step.at) return undefined;
		const index = answer.content.findIndex((each) => each.type === "toolCall" && each.id === step.toolCall);
		return (answer as { thinkingTimes?: readonly (readonly number[])[] }).thinkingTimes?.find(([at]) => at === index)?.[1];
	});
	const cards = useRegistry(ToolCards);
	const calls = useMemo(() => {`,
    ],
    [
      '\t\t\tstatus: "pending",\n\t\t\tsession,\n',
      '\t\t\tstatus: "pending",\n\t\t\tsmithWriting: true,\n\t\t\tsession,\n',
    ],
    [
      'output: "", images: [], diagnostics: [] };',
      'output: "", images: [], diagnostics: [], ...(since === undefined ? {} : { smithStarted: since }) };',
    ],
    ["[part, session, step.toolCall]", "[part, session, step.toolCall, since]"],
  ])
  patch("plugins/tools/coding-words.ts", [
    [
      '\tverb: "cardRan" | "cardRunning",',
      '\tverb: "cardRan" | "cardRunning" | "cardWritingCommand",',
    ],
    [
      '"cardRunning", "cardSearching")',
      'call.smithWriting ? "cardWritingCommand" : "cardRunning", "cardSearching")',
    ],
  ])
  patch("plugins/tools/messages.ts", [
    [
      "\t\tcardRunning:",
      "\t\tcardWritingCommand: (command: string) => `Writing ${command}`,\n\t\tcardRunning:",
    ],
  ])
  patch(folder + "codemode-card.ts", [
    [
      'running: () => ({ kind: "script", verb: messages.message("runningScript") })',
      'running: (call) => ({ kind: "script", verb: messages.message(call.smithWriting ? "writingScript" : "runningScript") })',
    ],
  ])
  patch(folder + "messages.ts", [
    [
      "\t\trunningScript:",
      '\t\twritingScript: "Writing a script",\n\t\trunningScript:',
    ],
  ])
  patch(folder + "steps-view.tsx", [
    [
      "failure === undefined && tool.durationMs === undefined ? undefined",
      "failure === undefined && tool.durationMs === undefined && tool.smithStarted === undefined ? undefined",
    ],
    [
      "<StepEnd word={failure} negative durationMs",
      "<StepEnd word={failure} negative since={tool.smithStarted} durationMs",
    ],
  ])
  patch(folder + "script-detail.tsx", [
    [
      "word === undefined && call.durationMs === undefined ? undefined",
      "word === undefined && call.durationMs === undefined && call.smithStarted === undefined ? undefined",
    ],
    [
      "<StepEnd word={word} negative={failure !== undefined} durationMs",
      "<StepEnd word={word} negative={failure !== undefined} since={call.smithStarted} durationMs",
    ],
  ])
  patch(folder + "call-parts.tsx", [
    [
      'import { type ReactNode, use } from "react";',
      'import { type ReactNode, use, useEffect, useRef } from "react";',
    ],
    [
      "\treadonly durationMs: number | undefined;\n}) {",
      "\treadonly durationMs: number | undefined;\n\treadonly since: number | undefined;\n}) {",
    ],
    [
      "\t\t\t{durationMs === undefined ? null : (",
      "\t\t\t{props.since === undefined || durationMs !== undefined ? null : <SmithRunning since={props.since} />}\n\t\t\t{durationMs === undefined ? null : (",
    ],
    [
      "/** A comma screen readers say before",
      `/** How long a call runs so far, from its first second. Written into the element: no render. */
function SmithRunning({ since }: { readonly since: number }) {
	const { t } = useMessages(messages);
	const element = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const write = () => {
			const seconds = Math.floor((Date.now() - since) / 1000);
			if (element.current !== null) element.current.textContent = seconds < 1 ? "" : t("elapsed", seconds);
		};
		write();
		const timer = setInterval(write, 1000);
		return () => clearInterval(timer);
	}, [since, t]);
	return <span aria-hidden="true" data-step-time="" ref={element} />;
}

/** A comma screen readers say before`,
    ],
  ])
}

// A block of code scrolls in place of a "Show all 32 lines" button. Remove once
// Roam's blocks have a height.
function patchBlocks(patch, add) {
  const source = readFileSync(
    new URL(`./transcript/${scroll}`, import.meta.url),
    "utf8"
  )
  const from = `import { useSmithScroll } from "./${scroll}";`
  const tools = "plugins/tools/"
  for (const place of [folder, tools]) add(place + scroll, source)
  patch(tools + "code-block.tsx", [
    [
      'import { messages } from "./messages.ts";',
      `import { messages } from "./messages.ts";\n${from}`,
    ],
    [
      "\t/** Which end of the code a cut keeps. */",
      "\t/** Its tool is writing it: the newest line stays in view. */\n\treadonly live?: boolean;\n\t/** Which end of the code a cut keeps. */",
    ],
    [
      '\tconst [open, setOpen] = useState(false);\n\tconst shown = SHOWN[keep];\n\tconst cut = lines.length > shown;\n\tconst drawn = useMemo(\n\t\t() => (open || !cut ? lines : keep === "start" ? lines.slice(0, shown) : lines.slice(-shown)),\n\t\t[open, cut, lines, keep, shown],\n\t);\n\tconst drawnCode = useMemo(() => drawn.join("\\n"), [drawn]);\n',
      '\tconst scroll = useSmithScroll(code, props.live === true);\n\tconst drawn = lines;\n\tconst drawnCode = useMemo(() => lines.join("\\n"), [lines]);\n',
    ],
    [
      'data-tools-code-state={open ? "open" : cut ? "cut" : "whole"}',
      'data-tools-code-state="whole"\n\t\t\t\tdata-smith-scroll=""\n\t\t\t\tref={scroll}',
    ],
    [
      '\t\t\t{cut ? (\n\t\t\t\t<Button\n\t\t\t\t\tclassName={styles.toggle}\n\t\t\t\t\thierarchy="tertiary"\n\t\t\t\t\tdensity="compact"\n\t\t\t\t\ticonEnd={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}\n\t\t\t\t\taria-expanded={open}\n\t\t\t\t\tonClick={() => setOpen(!open)}\n\t\t\t\t>\n\t\t\t\t\t{open ? t(keep === "end" ? "showLastLines" : "showFirstLines", shown) : t("showAllLines", lines.length)}\n\t\t\t\t</Button>\n\t\t\t) : null}\n',
      "",
    ],
  ])
  patch(tools + "command-detail.tsx", [
    ['keep="end"', 'keep="end"\n\t\t\t\tlive={call.status === "running"}'],
  ])
  patch(tools + "file-details.tsx", [
    [
      '<CodeBlock label={t("content")} keep="start"',
      '<CodeBlock label={t("content")} live={call.status === "pending" || call.status === "running"} keep="start"',
    ],
  ])
  patch(folder + "step-code.tsx", [
    [
      'import { messages } from "./messages.ts";',
      `import { messages } from "./messages.ts";\n${from}`,
    ],
    [
      "readonly error?: boolean }) {",
      "readonly error?: boolean; readonly live?: boolean }) {",
    ],
    [
      "<CutCode code={code} />",
      "<CutCode code={code} live={props.live === true} />",
    ],
    [
      "function CutCode({ code }: { readonly code: StepCode }) {",
      "function CutCode({ code, live }: { readonly code: StepCode; readonly live: boolean }) {",
    ],
    [
      '\tconst { t } = useMessages(messages);\n\tconst [open, setOpen] = useState(false);\n\tconst lines = useMemo(() => code.code.split("\\n"), [code.code]);\n\tconst cut = lines.length > SHOWN;\n\tconst shown = useMemo(\n\t\t() => (cut && !open ? lines.slice(0, SHOWN).join("\\n") : code.code),\n\t\t[cut, open, lines, code.code],\n\t);\n',
      "\tconst scroll = useSmithScroll(code.code, live);\n",
    ],
    [
      'data-step-code={open ? "open" : cut ? "cut" : "whole"}',
      'data-step-code="whole"',
    ],
    [
      "<CodeSnippet className={styles.snippet} data-language={code.language}>",
      '<CodeSnippet className={styles.snippet} data-language={code.language} data-smith-scroll="" ref={scroll}>',
    ],
    ["<CodeText code={shown}", "<CodeText code={code.code}"],
    [
      '\t\t\t{cut ? (\n\t\t\t\t<Button\n\t\t\t\t\tclassName={styles.toggle}\n\t\t\t\t\thierarchy="tertiary"\n\t\t\t\t\tdensity="compact"\n\t\t\t\t\ticonEnd={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}\n\t\t\t\t\taria-expanded={open}\n\t\t\t\t\tonClick={() => setOpen(!open)}\n\t\t\t\t>\n\t\t\t\t\t{open ? t("showLess") : t("showMore")}\n\t\t\t\t</Button>\n\t\t\t) : null}\n',
      "",
    ],
  ])
  patch(folder + "call-parts.tsx", [
    [
      '<CodeSection label={failed ? t("error") : t("output")} code={output} error={failed} />',
      '<CodeSection label={failed ? t("error") : t("output")} code={output} error={failed} live={tool.status === "running"} />',
    ],
  ])
}
