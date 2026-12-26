// What Smith has on a phone and Roam has not. `test/phone-parts.mjs` checks it.
export function patchPhone(patch) {
  // Agent and Changes always have their tab, after Conversation, where Roam has
  // them in the "+" list until they are open. Remove once a plugin can keep a
  // side entry's tab.
  patch("plugins/coding/session-strip-view.tsx", [
    [
      "\tconst [chat, ...views] = tabs.views;",
      `\tconst fixed = ["alivault.smith.agent", "pi.vcs.changes"];
	const rank = (pane: string) => {
		const at = fixed.indexOf(pane.replace(/^side:/, ""));
		return at < 0 ? fixed.length : at;
	};
	const [chat, ...others] = tabs.views;
	// Those not open yet, as closed tabs in the same places.
	const closed = fixed.flatMap((part): SessionTab[] => {
		const entry = tabs.entries.find((each) => each.part === part);
		if (entry === undefined || others.some((view) => view.pane === \`side:\${part}\`)) return [];
		return [{ pane: \`side:\${part}\` as PaneId, kind: "part", title: entry.title, icon: entry.icon, unseen: false, closable: false, pending: false, shown: false }];
	});
	const views = [...others, ...closed].sort((a, b) => rank(a.pane) - rank(b.pane));`,
    ],
    [
      "\t\t\t\t\telse tabs.show(view.pane);\n\t\t\t\t}}",
      `\t\t\t\t\telse if (closed.includes(view)) tabs.open({ kind: "part", part: view.pane.replace(/^side:/, "") });
					else tabs.show(view.pane);
				}}`,
    ],
    [
      "{view.shown && view.closable ? (",
      "{view.shown && view.closable && rank(view.pane) === fixed.length ? (",
    ],
    [
      "<StripPicker entries={tabs.entries}",
      "<StripPicker entries={tabs.entries.filter(({ part }) => !fixed.includes(part))}",
    ],
  ])
  // The project, branch and changes, below the name
  // (plugins/smith/appearance/title-details.tsx). Remove once a title can
  // extend Roam's own.
  patch("plugins/coding/screen-title.tsx", [
    [
      'import { Pi, type SessionId } from "@earendil-works/pi-roam/v1";',
      `import { Pi, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
const SmithDetails = plugin("alivault.smith").component<{ readonly session: SessionId; readonly place: string | undefined }>("title-details");`,
    ],
    [
      "icon={<HeaderMark session={session} />}\n\t\t\tsubtitle={shown.place}",
      "icon={<HeaderMark session={session} />}\n\t\t\tsubtitle={<SmithDetails session={session} place={shown.place} />}",
    ],
  ])
  // A send brings the conversation to its end, where the message is, on every
  // screen (plugins/smith/appearance/navigation.tsx). Remove once Roam does.
  patch("plugins/transcript/composer.tsx", [
    [
      "\t\t\tconst sendNumber = store.sent();\n",
      `\t\t\tconst sendNumber = store.sent();
			document.dispatchEvent(new CustomEvent("smith:sent", { detail: latest.current.props.draft }));
`,
    ],
  ])
  patch("plugins/transcript/transcript-view.tsx", [
    [
      "\t\t\t\t\t\t\t\t\tclassName={styles.transcript}",
      "\t\t\t\t\t\t\t\t\tdata-smith-conversation={`${session}/${conversation}`}\n\t\t\t\t\t\t\t\t\tclassName={styles.transcript}",
    ],
  ])
  patch("plugins/transcript/session-composer.tsx", [
    [
      'const placeholder = name === undefined ? undefined : t("placeholderTo", name);',
      'const placeholder = busy ? "Add a message to the queue…" : name === undefined ? undefined : t("placeholderTo", name);',
    ],
  ])
  // Copy, on the reader's own messages. Remove once a sent message takes a
  // plugin's actions.
  patch("plugins/transcript/rows/user-row.tsx", [
    [
      'import { EditIcon, plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";',
      `import { EditIcon, plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useEffect as useSmithEffect, useState as useSmithState } from "react";
const SmithCopyIcon = plugin("alivault.smith").component<{ readonly done: boolean }>("copy-icon");`,
    ],
    [
      "    const side = useSessionSide();\n",
      `    const side = useSessionSide();
    const [copied, setCopied] = useSmithState(false);
    useSmithEffect(() => {
      if (!copied) return;
      const timer = setTimeout(() => setCopied(false), 1800);
      return () => clearTimeout(timer);
    }, [copied]);
    const words = textOf(content);
    const copy: readonly MessageAction[] = sender.kind === "reader" && words.trim() !== "" ? [{ key: "copy", label: copied ? "Copied" : "Copy message", icon: <SmithCopyIcon done={copied} />, disabled: false, onPress: () => void navigator.clipboard?.writeText(words).then(() => setCopied(true), () => {}) }] : [];
`,
    ],
    [
      "actions={editable ? [{",
      "actions={editable || copy.length > 0 ? [...(editable ? [{",
    ],
    [
      "onPress: () => side.open(branches, entry.id) }] : undefined}",
      "onPress: () => side.open(branches, entry.id) }] : []), ...copy] : undefined}",
    ],
  ])
}
