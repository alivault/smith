// Remove once SessionSearch supports archives. Keep the index and ranking
// private to pi.search; never grant archived sessions live worker access.
export function patchSearch(patch) {
  const placement = 'placement: obj({ kind: lit("live") })'
  for (const file of [
    "plugins/search/contract.ts",
    "dist/plugins/search/contract.js",
  ])
    patch(file, [
      [
        placement,
        'placement: obj({ kind: oneOf("live", "archived"), parent: opt(WorkspaceId) })',
      ],
    ])
  patch("plugins/search/session-search.ts", [
    [
      "import { SessionAccess }",
      `import { ArchivedPlace } from "@earendil-works/pi-roam/v1";
import { OwnerAccess, SessionAccess }`,
    ],
    [
      "return hasRead(access) !== null;",
      "return hasRead(access) !== null || (await archived(person, session, ctx)) !== null;",
    ],
    [
      "return null;\n}\n\nfunction sessionAccess",
      `return archived(person, session, ctx);
}

// Archive visibility alone isn't permission to read a transcript. Only the
// owner gets this fallback, in both passes, as the actual person asking.
async function archived(person: PersonId, session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<SearchPlace | null> {
 const owner = await ctx.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
 try {
  if (!owner.owner.value) return null;
  const place = await ctx.get(ArchivedPlace, { workspace: session });
  try {
   if (place.state.value.kind !== "live" || !owner.owner.value || !place.parent.value) return null;
   return { title: place.name.value, path: [], placement: { kind: "archived", parent: place.parent.value } };
  } finally { place.release(); }
 } catch (error) {
  if (isChordError(error) && error.code === "forbidden") return null;
  throw error;
 } finally { owner.release(); }
}

function sessionAccess`,
    ],
  ])
  patch("plugins/search/message-results.tsx", [
    [
      "const context = path ?",
      `if (hit.place.placement.kind === "archived") return (
   <SearchDialog.Result disabled data-search-hit="">
    <Stack gap="xxSmall" align="stretch">
     <Text>{title} · Archived</Text>
     <MessageExcerpt snippet={hit.snippet} phrases={phrases} />
    </Stack>
   </SearchDialog.Result>
  );
  const context = path ?`,
    ],
  ])
}
