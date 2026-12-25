import { smith } from "../plugin.ts"
export const tunnelWords = smith.messages(
  { en: { refused: (why: string) => why } },
  "ssh-forward"
)
