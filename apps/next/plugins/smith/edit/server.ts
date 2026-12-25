import type {
  Ctx,
  FacetHost,
  PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { admitOwner, ownerMachine } from "../machines/owner.ts"
import { FileEdits, messages } from "./contract.ts"
import { textFile } from "./text-file.ts"

const denied = messages.message("denied")
const unavailable = messages.message("unavailable")

export function serveFileEdits(host: FacetHost<PiRoamPrincipal>) {
  /** Saves of one file one after the other: each compares, then writes. */
  const saves = new Map<string, Promise<unknown>>()
  host.serve(
    FileEdits,
    ({ session }, principal, _admitted, self) => {
      const reach = ownerMachine(self, principal, session, {
        denied,
        unavailable,
      })
      const file = async (machine: MachineId, path: string, ctx: Ctx) =>
        textFile(await reach(machine, ctx), path, ctx)
      return {
        stamp: async ({ machine, path }, ctx) =>
          (await file(machine, path, ctx)).stamp(),
        open: async ({ machine, path }, ctx) =>
          (await file(machine, path, ctx)).open(),
        async save({ machine, path, text, version, over }, ctx) {
          const key = `${machine}\n${path}`
          const before = saves.get(key)
          const mine = (async () => {
            await before?.catch(() => {})
            return (await file(machine, path, ctx)).save(text, version, over)
          })()
          saves.set(key, mine)
          try {
            return await mine
          } finally {
            if (saves.get(key) === mine) saves.delete(key)
          }
        },
      }
    },
    {
      admit: ({ session }, principal, self) =>
        admitOwner(self, principal, session, denied),
    }
  )
}
