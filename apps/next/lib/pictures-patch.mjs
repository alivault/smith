import { readFileSync } from "node:fs"

export const pictures = ["smith-picture-parts.ts", "smith-pictures.tsx"]

// An attached picture stands above the text, with a button that removes it
// (plugins/smith/composer/pictures.tsx). Roam puts a chip with the file's name
// into the text. Remove once a plugin can draw the files of a draft.
// `test/pictures.mjs` checks it.
export function patchPictures(patch, add) {
  const folder = "plugins/transcript/"
  for (const name of pictures)
    add(
      folder + name,
      readFileSync(new URL(`./transcript/${name}`, import.meta.url), "utf8")
    )
  patch(folder + "uploads.ts", [
    [
      'import { transcriptWeb } from "./web-plugin.ts";',
      'import { transcriptWeb } from "./web-plugin.ts";\nimport { keepPicture } from "./smith-pictures.tsx";',
    ],
    [
      "\treadonly notices: () => UploadNotices;",
      "\treadonly file: (id: string) => File | undefined;\n\treadonly notices: () => UploadNotices;",
    ],
    [
      "\t\tnotices: () => said().notices,",
      "\t\tfile: (id) => jobs.get(id)?.file,\n\t\tnotices: () => said().notices,",
    ],
    [
      "const mention: MentionChip = { ...result.mention, id: crypto.randomUUID() };",
      "const mention: MentionChip = { ...result.mention, id: crypto.randomUUID() };\n\t\t\t\t\tkeepPicture(result.mention, job.file);",
    ],
  ])
  // A sent message shows them too, below its words.
  patch(folder + "rows/user-row.tsx", [
    [
      'import { TranscriptContext } from "../transcript-context.ts";',
      'import { useSaid } from "../smith-pictures.tsx";\nimport { TranscriptContext } from "../transcript-context.ts";',
    ],
    [
      '\tconst own = sender.kind === "reader";\n',
      `\tconst own = sender.kind === "reader";
	const said = useSaid(props.text, props.mentions ?? NO_MENTIONS, props.body === undefined && props.agentOutput !== true);
`,
    ],
    [
      "\t\t\t) : (\n\t\t\t\t<Message.Text\n\t\t\t\t\tclassName={styles.saidText}",
      '\t\t\t) : said.pictures !== null && said.text.trim() === "" ? null : (\n\t\t\t\t<Message.Text\n\t\t\t\t\tclassName={styles.saidText}',
    ],
    [
      "<SaidText mentions={props.mentions ?? NO_MENTIONS} text={props.text} />\n\t\t\t\t</Message.Text>\n\t\t\t)}",
      "<SaidText mentions={said.mentions} text={said.text} />\n\t\t\t\t</Message.Text>\n\t\t\t)}\n\t\t\t{said.pictures}",
    ],
  ])
  patch(folder + "composer.tsx", [
    [
      'import { withChipAt } from "./named-mention.ts";',
      `import { withChipAt } from "./named-mention.ts";
import { addPictures, editText, removeLastPicture, SmithPictures, textOf, useHasPictures, withPictures } from "./smith-pictures.tsx";`,
    ],
    [
      "const message = (at === undefined ? undefined : withChipAt(value, at.at, at.chip)) ?? value;",
      "const message = withPictures(store, (at === undefined ? undefined : withChipAt(value, at.at, at.chip)) ?? value);",
    ],
    [
      "\t\t\tconst chat = latest.current.props.chat;\n",
      `\t\t\tif (native.key === "Backspace" && !native.repeat && removeLastPicture(store)) {
				event.preventDefault();
				return;
			}
			const chat = latest.current.props.chat;
`,
    ],
    [
      "[isSend, isQueue, isSendOther, isChatMode, touch, sendAs],",
      "[isSend, isQueue, isSendOther, isChatMode, touch, sendAs, store],",
    ],
    [
      "if (chips.length > 0) details.insert(spaced(chips));",
      `const others = addPictures(store, chips);
			if (others.length > 0) details.insert(spaced(others));
			else if (chips.length > 0) focusText();`,
    ],
    [
      "[attach, holding, uploads],",
      "[attach, holding, uploads, store, focusText],",
    ],
    [
      '<Composer.InputGroup data-composer-field="">',
      '<Composer.InputGroup data-composer-field="">\n\t\t\t\t<SmithPictures store={store} uploads={uploads} where={where} />',
    ],
    [
      "\t\t\t\t\t<SendOrStop\n",
      "\t\t\t\t\t<SendOrStop\n\t\t\t\t\t\tstore={store}\n",
    ],
    [
      "[t, stoppable, stop, where, controls, placeholder, attachable, menu, onPromptKey, chatOn, chatToggle],",
      "[t, stoppable, stop, where, controls, placeholder, attachable, menu, onPromptKey, chatOn, chatToggle, store, uploads],",
    ],
    ["onValueChange={store.edit}", "onValueChange={smithEdit}"],
    [
      "\t\t\t\t\tvalue={value}\n\t\t\t\t>",
      "\t\t\t\t\tvalue={textOf(value)}\n\t\t\t\t>",
    ],
    [
      "\tuseEffect(() => marks.track(value), [marks, value]);",
      "\tconst smithEdit = useMemo(() => editText(store), [store]);\n\tuseEffect(() => marks.track(value), [marks, value]);",
    ],
    [
      "function SendOrStop({\n\tstop,",
      "function SendOrStop({\n\tstore,\n\tstop,",
    ],
    [
      "}: {\n\treadonly stop: (() => void) | undefined;\n\treadonly sendAs:",
      "}: {\n\treadonly store: DraftStore;\n\treadonly stop: (() => void) | undefined;\n\treadonly sendAs:",
    ],
    [
      "\tconst { empty } = Composer.useStatus();\n\tconst disabled",
      "\tconst unwritten = Composer.useStatus().empty;\n\tconst pictures = useHasPictures(store);\n\tconst empty = unwritten && !pictures;\n\tconst disabled",
    ],
  ])
}
