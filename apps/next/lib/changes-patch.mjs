import { readFileSync } from "node:fs"

// The Changes pane is Smith's (plugins/smith/changes): the working copy and the
// history in one, as in Smith. It keeps Roam's diffs, comments and reads, which
// smith-review.tsx lends it. Remove once Roam gives plugins its diff with
// comments and a component for the pane.
export const lentFile = "smith-review.tsx"
export function patchChanges(patch, add) {
  add(
    `plugins/vcs/${lentFile}`,
    readFileSync(new URL(`./vcs/${lentFile}`, import.meta.url), "utf8")
  )
  const review = "\t\t\t\t<RepositoryReview\n\t\t\t\t\tconversation={where.key}"
  const types = 'import { type Loaded, LoadSlots, useLoad } from "./load.ts";'
  patch("plugins/vcs/changes-pane.tsx", [
    [types, `${types}\nimport { SmithReview } from "./smith-review.tsx";`],
    [review, review.replace("RepositoryReview", "SmithReview")],
  ])
  patch("plugins/vcs/web.tsx", [
    [
      'import { CallSplitIcon, CheckRow } from "@earendil-works/pi-roam/v1/web";',
      'import { CallSplitIcon, CheckRow, Components } from "@earendil-works/pi-roam/v1/web";\nimport { lent } from "./smith-review.tsx";',
    ],
    [
      "\tentryRenderer(self, ReviewComments, ReviewCommentsBody);",
      "\tself.contribute(Components, lent);\n\tentryRenderer(self, ReviewComments, ReviewCommentsBody);",
    ],
  ])
  patch("plugins/vcs/diff-lines.tsx", [
    [
      "\tif (number === undefined) return <span",
      `\tif (onSelect === undefined && number !== undefined) return <span className={styles.number}>{number}</span>;
	if (number === undefined) return <span`,
    ],
  ])
  // A file's head is Smith's too (plugins/smith/changes/file.tsx).
  const pane =
    'import { FilePane } from "@earendil-works/pi-roam/v1/web/files";'
  const head = "\t\t\t<header className={styles.fileHead}>"
  const end = "\t\t\t</header>\n\t\t\t{previous === undefined || !open"
  patch("plugins/vcs/file-section.tsx", [
    [
      pane,
      `${pane}
import { plugin as smithWeb } from "@earendil-works/pi-roam/v1/web";
const SmithFileHead = smithWeb("alivault.smith").component<{
	readonly file: ChangedFile;
	readonly open: boolean;
	readonly viewed: boolean;
	readonly stale: boolean;
	readonly comments: number;
	/** All lines are shown; none: there is nothing more to show. */
	readonly whole: boolean | undefined;
	readonly onOpen: (open: boolean) => void;
	readonly onViewed: (viewed: boolean) => void;
	readonly onWhole: (whole: boolean) => void;
	readonly openFile: () => void;
}>("changed-file");`,
    ],
    [
      head,
      `\t\t\t<SmithFileHead
				comments={commentCount}
				file={file}
				onOpen={(next) => {
					if (viewed) onViewed(path, false);
					onOpen(path, next);
				}}
				onViewed={(on) => onViewed(path, on)}
				onWhole={setWhole}
				open={open}
				openFile={openFile}
				stale={stale}
				viewed={viewed}
				whole={canShowContext ? whole : undefined}
			/>
			{true ? null : (\n${head}`,
    ],
    [end, end.replace("</header>", "</header>)}")],
  ])
}
