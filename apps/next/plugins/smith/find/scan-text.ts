/** Finds the words as they are written, in any case. */
export const matcher = (query: string) =>
  new RegExp(query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu")
