// At the end of a run, Durable places the waiting steers together with the
// first follow-up. A follow-up is meant for after that work, so it waits for the
// end of the run that the steers start. Together with `followUpMode` (see
// plugins/smith/context/worker.ts) each follow-up then gets a turn of its own.
// Durable is part of the worker's bundle. Remove once it places follow-ups only
// when no steer waits.
export function patchQueue(patch) {
  patch("dist/worker.js", [
    [
      '...final?pick2("followUp",boundary.followUpMode):[]]',
      '...final&&!items.some((item2)=>item2.mode==="steer")?pick2("followUp",boundary.followUpMode):[]]',
    ],
  ])
  // Waiting messages stand in the order the agent takes them, and the reader's
  // own can be dragged (plugins/smith/queue). Remove once Roam orders them so,
  // and its messages take a plugin's actions.
  const from = 'import { steersFirst } from "'
  patch("plugins/transcript/rows.ts", [
    [
      'import type { RowCache } from "./row-cache.ts";',
      `import type { RowCache } from "./row-cache.ts";\n${from}./smith-turns.ts";`,
    ],
    [
      '\t| { readonly kind: "queued"; readonly key: string; readonly item: number }',
      `\t| { readonly kind: "queued"; readonly key: string; readonly item: number }
	| { readonly kind: "queue-line"; readonly key: string; readonly mode: "steer" | "followUp"; readonly empty: boolean }`,
    ],
    [
      '\tfor (const input of slices.queued) {\n\t\tif (showsQueuedInput(input)) rows.push({ kind: "queued", key: `q:${input.id}`, item: input.id });\n\t}',
      `\tconst waiting = steersFirst(slices.queued.filter(showsQueuedInput));
	for (const mode of waiting.length > 0 ? (["steer", "followUp"] as const) : []) {
		const own = waiting.filter((input) => (input.mode === "followUp") === (mode === "followUp"));
		rows.push({ kind: "queue-line", key: \`qh:\${mode}\`, mode, empty: own.length === 0 });
		for (const input of own) rows.push({ kind: "queued", key: \`q:\${input.id}\`, item: input.id });
	}`,
    ],
    [
      '\tif (row.kind === "working") return other.kind',
      '\tif (row.kind === "queue-line") return other.kind === "queue-line" && row.empty === other.empty;\n\tif (row.kind === "working") return other.kind',
    ],
  ])
  patch("plugins/transcript/rows/row-view.tsx", [
    [
      '\t\tcase "queued":',
      '\t\tcase "queue-line":\n\t\t\treturn <SmithQueueLine mode={row.mode} empty={row.empty} />;\n\t\tcase "queued":',
    ],
    ["QueuedRow,", "QueuedRow, SmithQueueLine,"],
  ])
  patch("plugins/transcript/rows/live-rows.tsx", [
    // The line above them says how they wait, not each message.
    [
      "note: shared ? undefined : labels.queued(queued.mode),",
      "note: undefined,",
    ],
    [
      "\tconst labels = useMessageLabels();\n\tconst senders = use(SendersContext);\n\tconst { withdraw }",
      "\tconst senders = use(SendersContext);\n\tconst { withdraw }",
    ],
    [
      '\tconst shared = useLiveSelection("queued", (inputs) => sharesNext(inputs, item));\n',
      "",
    ],
    [
      "/** A queued input as the transcript shows it",
      `/** The line above the messages that wait one way. */
export function SmithQueueLine({ mode, empty }: { readonly mode: "steer" | "followUp"; readonly empty: boolean }) {
	const labels = useMessageLabels();
	return <div data-smith-queue-line={empty ? "empty" : mode}>{labels.queued(mode)}</div>;
}

/** A queued input as the transcript shows it`,
    ],
    [
      'import { DrawnBody } from "./entry-row.tsx";',
      `import { DrawnBody } from "./entry-row.tsx";
${from}../smith-turns.ts";
import { plugin as smithWeb } from "@earendil-works/pi-roam/v1/web";
const SmithQueueMove = smithWeb("alivault.smith").component<{
	readonly session: ReturnType<typeof useTranscript>["session"];
	readonly conversation: ReturnType<typeof useTranscript>["conversation"];
	readonly item: number;
	readonly order: string;
	readonly failed: (error: string) => void;
}>("queue-move");
const SmithGrip = smithWeb("alivault.smith").component<object>("queue-grip");`,
    ],
    [
      "const shown = inputs.filter(showsQueuedInput);",
      "const shown = steersFirst(inputs.filter(showsQueuedInput));",
    ],
    [
      "\tconst taking = action.pending;\n",
      `\tconst taking = action.pending;
	const order = useLiveSelection("queued", (inputs) => steersFirst(inputs.filter(showsQueuedInput)).map(({ id, mode }) => \`\${id}:\${mode}\`).join(" "));
`,
    ],
    [
      "const actions: readonly MessageAction[] = [\n",
      `const actions: readonly MessageAction[] = [
		{ key: "move", label: "Drag, or press an arrow key, to reorder or change between steer and follow-up", icon: <SmithGrip />, disabled: false, onPress: () => {} },
`,
    ],
    [
      "return <UserMessage {...message} actions={actions} />;",
      `return (
		<>
			<UserMessage {...message} actions={actions} />
			<SmithQueueMove conversation={conversation} item={item} order={order} session={session} failed={(error) => draft.failed(error)} />
		</>
	);`,
    ],
  ])
}
