import {
  allow,
  callerKeyOf,
  type Ctx,
  deny,
  type AdmitSelf,
  type Self,
  forbidden,
  type MessageData,
  type PiRoamPrincipal,
  type SessionId,
} from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import {
  callerOfPrincipal,
  givesTo,
  OwnerAccess,
  Things,
} from "@earendil-works/pi-roam/v1/server"
import {
  MachineConnections,
  reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments"
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files"

type Denied = MessageData
const present = allow({})

/**
 * For what a person does by hand on the machine of a session: only an owner of
 * this Smith who reaches the session, with Use on the machine. Asked again at
 * every call, so taking either away ends it.
 */
export function ownerMachine(
  self: Self<PiRoamPrincipal>,
  principal: PiRoamPrincipal,
  session: SessionId,
  words: { denied: Denied; unavailable: Denied }
) {
  const caller = callerOfPrincipal(principal)
  const things = self.get(Things, {})
  const machines = self.registry(MachineConnections)
  const { owner } = self.get(OwnerAccess, { callerKey: callerKeyOf(caller) })
  const answers = givesTo(self, session, caller)
  return async (machine: MachineId, ctx: Ctx) => {
    const refuse = (message: Denied) => forbidden("smith: machine", { message })
    if (
      principal.kind !== "person" ||
      !owner.value ||
      !Object.hasOwn(answers.value, session)
    )
      throw refuse(words.denied)
    const access = await placeReachNow(
      things,
      { workspace: session, machine },
      caller,
      ctx
    )
    if (access.kind !== "use") throw refuse(words.denied)
    const on = await reachMachine(things, machines.value, session, machine, ctx)
    if (!on) throw refuse(words.unavailable)
    return on.env
  }
}

export function admitOwner(
  self: AdmitSelf,
  principal: PiRoamPrincipal,
  session: SessionId,
  message: Denied
) {
  const caller = callerOfPrincipal(principal)
  const { owner } = self.get(OwnerAccess, { callerKey: callerKeyOf(caller) })
  const answers = givesTo(self, session, caller)
  const denied = deny("smith: owner required", message)
  return self.derive([owner, answers], ([isOwner, given]) =>
    principal.kind === "person" && isOwner && Object.hasOwn(given, session)
      ? present
      : denied
  )
}
