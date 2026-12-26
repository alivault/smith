// Added by lib/changes-patch.mjs. Smith draws the Changes pane
// (plugins/smith/changes). This lends it Roam's diffs with their comments, and
// says when the agent's turn ended.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { codeLanguage, componentOf, plugin } from "@earendil-works/pi-roam/v1/web";
import { type ComponentProps, useMemo } from "react";
import { type Thread, threadsOf } from "./anchors.ts";
import { StaleReview, ThreadCard, type Review } from "./comments.tsx";
import type { Comment } from "./contract.ts";
import { DiffLines } from "./diff-lines.tsx";
import { FileSection, type SectionPlace } from "./file-section.tsx";
import { LoadSlots } from "./load.ts";
import { parsePatch } from "./patch.ts";
import { useTurnEnds } from "./turns.ts";

const NO_ROWS: ReadonlySet<number> = new Set();
const NO_COMMENTS: readonly Comment[] = [];
const slots = new LoadSlots(4);
const own = plugin("pi.vcs");

type DiffProps = { readonly text: string; readonly path: string; readonly layout: "unified" | "split" };
/** One patch, without comments: its line numbers are no buttons. */
function Diff({ text, path, layout }: DiffProps) {
	const parsed = useMemo(() => parsePatch(text), [text]);
	return (
		<DiffLines
			language={codeLanguage(path)}
			layout={layout}
			onSelect={undefined as never}
			parsed={parsed}
			selection={undefined}
			under={() => null}
			underRows={NO_ROWS}
		/>
	);
}

type FileProps = Omit<ComponentProps<typeof FileSection>, "threads" | "place"> & {
	readonly place: Omit<SectionPlace, "slots">;
	readonly comments: readonly Comment[] | undefined;
};
function File({ place, comments = NO_COMMENTS, ...props }: FileProps) {
	const whole = useMemo(() => ({ ...place, slots }), [place]);
	const threads = useMemo((): readonly Thread[] => threadsOf(comments), [comments]);
	return <FileSection {...props} place={whole} threads={threads} />;
}

type ThreadsProps = { readonly comments: readonly Comment[]; readonly review: Review; readonly stale: boolean };
function Threads({ comments, review, stale }: ThreadsProps) {
	const threads = useMemo(() => threadsOf(comments), [comments]);
	return (
		<StaleReview value={stale}>
			{threads.map((thread) => (
				<ThreadCard apart="elsewhere" key={thread.start.comment} review={review} thread={thread} />
			))}
		</StaleReview>
	);
}

export const lent = [
	componentOf(own.component<DiffProps>("smith-diff"), Diff),
	componentOf(own.component<FileProps>("smith-file"), File),
	componentOf(own.component<ThreadsProps>("smith-threads"), Threads),
];

type Where = { readonly session: SessionId; readonly location: Location };
const Changes = plugin("alivault.smith").component<Where & { readonly turns: number }>("changes");
export function SmithReview({ conversation, ...where }: Where & { readonly conversation: ConversationKey }) {
	return <Changes {...where} turns={useTurnEnds(where.session, conversation)} />;
}
