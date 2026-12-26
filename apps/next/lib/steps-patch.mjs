import { readFileSync } from "node:fs"

/** Smith's own files in Roam's transcript. */
export const added = ["smith-turns.ts", "smith-work.tsx"]
export const narration = "smith-narration.ts"
const folder = "plugins/transcript/"

// Roam shows a run of steps as one line, and opens it in a pane of its own.
// Here each step is a line that opens in place, and a turn's work becomes one
// line when it is over, "Worked for 4m 3s". Remove once upstream lets a plugin
// draw a run and group the rows of a turn. `test/steps.mjs` checks it.
export function patchSteps(patch, add) {
  patchThinking(patch, add)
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
import { smithTurns, type WorkRowOf } from "./smith-turns.ts";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
const smithInput = (entry: Parameters<typeof inputAuthor>[0]) => inputAuthor(entry) !== undefined;`,
    ],
    [
      "const rows = useMemo<readonly AnyRow[]>(() => {",
      `const smithKept = useRef(new Map<string, WorkRowOf>());
	const rows = useMemo<readonly (AnyRow | WorkRowOf)[]>(() => {`,
    ],
    [
      "return handed.length === 0 ? shown : [...shown, ...handed.map(handedRow)];\n\t}, [committed, index, line, current, tail, handed]);",
      `const smith = detail === 4 ? shown : smithTurns(shown, busy, revealEntry, smithInput, smithKept.current);
		return handed.length === 0 ? smith : [...smith, ...handed.map(handedRow)];
	}, [committed, index, line, current, tail, handed, detail, busy, revealEntry]);`,
    ],
    [
      "useCallback((row: AnyRow, visit: object | undefined)",
      "useCallback((row: AnyRow | WorkRowOf, visit: object | undefined)",
    ],
    [
      "anchorOf={scrollAnchor}",
      "anchorOf={scrollAnchor as (row: AnyRow | WorkRowOf) => string}",
    ],
    [
      "anchorAliasOf={scrollAnchorAlias}",
      "anchorAliasOf={scrollAnchorAlias as (row: AnyRow | WorkRowOf) => string | undefined}",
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

// How long the model thought is kept with its message, as [part, start, end],
// beside the `durationMs` of the whole. Remove once pi-ai times its parts. And
// text that came as thinking reaches the page as text; remove once pi-ai does
// that. `test/steps.mjs` checks both.
function patchThinking(patch, add) {
  patch("dist/worker.js", [
    [
      "changes=new PartialChanges,flush=()=>{",
      `changes=new PartialChanges,smithTimes=[],smithTimed=(event2)=>{
if(event2.type==="thinking_start")smithTimes.push([event2.contentIndex,Date.now()]);
else if(event2.type==="thinking_end"){let time=smithTimes.find(each2=>each2[0]===event2.contentIndex&&each2.length===2);time&&time.push(Date.now())}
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
