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
    // One that its sender is editing waits, and so do those behind it.
    [
      "item2.mode===mode?[index2]:[]);return queueMode",
      "item2.mode===mode?[index2]:[]),smithHeld=indexes.findIndex((index2)=>items[index2].smithHeld>Date.now());smithHeld>=0&&(indexes=indexes.slice(0,smithHeld));return queueMode",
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
  // The reader's own is edited in its bubble, and keeps its place.
  patch("plugins/transcript/rows/user-row.tsx", [
    [
      "\treadonly body?: ReactNode;\n}) {",
      "\treadonly body?: ReactNode;\n\t/** Its field while it is edited, in place of its words. */\n\treadonly edit?: ReactNode;\n}) {",
    ],
    [
      "{props.body !== undefined ? (",
      "{props.edit !== undefined ? props.edit : props.body !== undefined ? (",
    ],
    // ui/title-tips.tsx makes it a tooltip.
    [
      "aria-label={action.label}\n\t\t\t\t\tdata-transcript-action",
      'aria-label={action.label}\n\t\t\t\t\ttitle={action.key === "move" ? undefined : action.label}\n\t\t\t\t\tdata-transcript-action',
    ],
  ])
  // A Stop during an edit gives back what is written, not what was sent.
  patch("plugins/transcript/taken-back.ts", [
    [
      "if (await next.take()) store.takenBack(next.message);",
      "const taken = await next.take();\n\t\t// The row that is edited leaves the page a moment later.\n\t\tif (smithEdits.size > 0) await new Promise((done) => setTimeout(done, 300));\n\t\tif (taken) store.takenBack(smithReworded.get(next.item) ?? next.message);\n\t\tsmithReworded.delete(next.item);",
    ],
    [
      "/** What the hook reads of the feed",
      "/** What was written in messages that left the queue during their edit, by item. */\nexport const smithReworded = new Map<number, Message | undefined>();\n/** What is written in the messages that are edited now. */\nexport const smithEdits = new Map<string, string>();\n\n/** What the hook reads of the feed",
    ],
  ])
  patch("plugins/transcript/rows/live-rows.tsx", [
    [
      'import { type ComponentProps, use } from "react";',
      'import { type ComponentProps, use, useState } from "react";',
    ],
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
import { saidWithPictures } from "../smith-picture-parts.ts";
import { smithEdits, smithReworded } from "../taken-back.ts";
import { plugin as smithWeb } from "@earendil-works/pi-roam/v1/web";
type SmithParts = readonly (string | number | { readonly machine: string; readonly path: string; readonly label: string })[];
const SmithQueueEdit = smithWeb("alivault.smith").component<{
	readonly session: ReturnType<typeof useTranscript>["session"];
	readonly conversation: ReturnType<typeof useTranscript>["conversation"];
	readonly item: number;
	readonly said: string;
	readonly written: string;
	readonly write: (text: string) => void;
	readonly mentions: readonly { readonly label: string; readonly index: number }[];
	readonly pictures: readonly { readonly label: string; readonly index: number; readonly subject: unknown }[];
	readonly waits: () => boolean;
	readonly close: () => void;
	readonly gone: (parts: SmithParts | undefined) => void;
	readonly failed: (error: string) => void;
}>("queue-edit");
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
	const { live } = useTranscript().model;
	const editKey = \`\${session}:\${conversation}:\${item}\`;
	const [editing, setEditing] = useState(() => smithEdits.has(editKey));
	const mentions = message.mentions ?? [];
	const said = saidWithPictures(message.text, mentions.map((mention, index) => ({ ...mention, index })));
	const close = () => {
		smithEdits.delete(editKey);
		setEditing(false);
	};
	const field = editing ? (
		<SmithQueueEdit
			session={session}
			conversation={conversation}
			item={item}
			said={said.text}
			written={smithEdits.get(editKey) ?? said.text}
			write={(text) => smithEdits.set(editKey, text)}
			mentions={said.mentions}
			pictures={said.pictures}
			waits={() => shownInput(live.get("queued"), item) !== undefined}
			close={close}
			gone={(parts) => {
				close();
				smithReworded.set(item, parts?.flatMap((part) => {
					if (typeof part === "string") return [part];
					const mention = typeof part === "object"
						? { type: "pi.files.file" as SentMention["type"], subject: { machine: part.machine, path: part.path }, label: part.label }
						: mentions[part]!;
					return saidValue(\`@\${mention.label}\`, [{ ...mention, at: 0, end: mention.label.length + 1 } as SentMention]);
				}));
				// A Stop gives it back by itself, with these words.
				setTimeout(() => {
					if (!smithReworded.has(item)) return;
					const written = smithReworded.get(item);
					smithReworded.delete(item);
					if (written !== undefined) draft.takenBack(written);
					draft.failed(t("queuedGone"));
				}, 1500);
			}}
			failed={(error) => draft.failed(error)}
		/>
	) : undefined;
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
      "icon: <EditIcon />,\n\t\t\tdisabled: taking,\n\t\t\tonPress: () => void takeBack(),",
      "icon: <EditIcon />,\n\t\t\tdisabled: taking,\n\t\t\tonPress: () => {\n\t\t\t\tsmithEdits.set(editKey, said.text);\n\t\t\t\tsetEditing(true);\n\t\t\t},",
    ],
    // Edit is in the queue itself, so removing a message only removes it.
    [
      '\t\telse if (props.takeBack === "edit-cancel")\n\t\t\tdraft.takenBack(saidValue(message.text, message.mentions ?? NO_MENTIONS));\n',
      "",
    ],
    ['label: t("cancelQueued"),', 'label: "Remove from queue",'],
    [
      "return <UserMessage {...message} actions={actions} />;",
      `return (
		<>
			<UserMessage {...message} {...(editing ? { pending: false, edit: field } : { actions })} />
			<SmithQueueMove conversation={conversation} item={item} order={order} session={session} failed={(error) => draft.failed(error)} />
		</>
	);`,
    ],
  ])
}
