// At the end of a run, Durable places the waiting steers together with the
// first follow-up. A follow-up is meant for after that work, so it waits for the
// end of the run that the steers start. Together with `followUpMode` (see
// plugins/smith/context/worker.ts) each follow-up then gets a turn of its own.
// Durable is part of the worker's bundle. Remove once it places follow-ups only
// when no steer waits. `test/composer.mjs` checks it.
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
    ["of slices.queued) {", "of steersFirst(slices.queued)) {"],
  ])
  patch("plugins/transcript/rows/live-rows.tsx", [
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
	const several = order.includes(" ");
`,
    ],
    [
      "const actions: readonly MessageAction[] = [\n",
      `const actions: readonly MessageAction[] = [
		...(several ? [{ key: "move", label: "Drag to reorder, or press an arrow key", icon: <SmithGrip />, disabled: false, onPress: () => {} }] : []),
`,
    ],
    [
      "return <UserMessage {...message} actions={actions} />;",
      `return (
		<>
			<UserMessage {...message} actions={actions} />
			{several ? <SmithQueueMove conversation={conversation} item={item} order={order} session={session} failed={(error) => draft.failed(error)} /> : null}
		</>
	);`,
    ],
  ])
}
