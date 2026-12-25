import {
  allow,
  callerKeyOf,
  type Ctx,
  contribute,
  deny,
  type FacetHost,
  forbidden,
  invalid,
  type PiRoamPrincipal,
  until,
  withAbortSignal,
  Workspace,
} from "@earendil-works/pi-roam/v1"
import {
  callerOfPrincipal,
  OwnerAccess,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import { extensionFolder } from "../entry.ts"
import { smith } from "../../plugin.ts"
import { BrowserSettings, messages, OwnTab } from "./contract.ts"
import {
  CookieImporter,
  publicProfile,
  readImportedCookies,
  registrableDomain,
  removeImportedCookieFile,
  writeImportedCookies,
} from "./cookies.ts"
import { ChromeHub } from "./hub.ts"

const denied = messages.message("denied")
function refuse(error: unknown) {
  const why = error instanceof Error ? error.message : "That did not work."
  // The agent reads the first, a person the second.
  return invalid("args", why, { message: messages.message("refused", why) })
}
/** Long enough to walk to the computer. */
const patience = 5 * 60_000

export function serveOwnBrowser(host: FacetHost<PiRoamPrincipal>) {
  // One for the server's life, made when it is first needed.
  let made: { hub: ChromeHub; importer: CookieImporter } | undefined
  contribute(host, smith.id("chrome-hub"), (self) => {
    const runtime = self.registry(ServerRuntime)
    self.open(
      async () => {
        const { dataDir } = runtime.value
        const address = runtime.value.listening()
        const own = address && "port" in address ? address.port : 0
        const hub = new ChromeHub({
          dataDir,
          // Beside Smith's own, so the extension finds it after a restart.
          port: own && own < 65535 ? own + 1 : 0,
        })
        made = { hub, importer: new CookieImporter() }
        // Extensions that are paired reconnect by themselves.
        if (hub.pairings.list().length) await hub.start().catch(() => {})
        return hub
      },
      async (hub) => {
        made = undefined
        await hub.close()
      }
    )
  })
  const now = () => {
    if (!made) throw refuse(new Error("Smith is starting. Try again shortly."))
    return made
  }

  host.serve(
    BrowserSettings,
    (_params, principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const access = self.get(OwnerAccess, {
        callerKey: callerKeyOf(callerOfPrincipal(principal)),
      })
      /** Only the person themself, signed in. Sign-ins are at stake here. */
      function own(ctx: Ctx<PiRoamPrincipal>) {
        if (
          principal.kind !== "person" ||
          ctx.principal?.kind !== "person" ||
          ctx.principal.person !== principal.person ||
          !ctx.principal.signIn ||
          !access.owner.value
        )
          throw forbidden("browser: owner required", { message: denied })
        return {
          ...now(),
          signIn: ctx.principal.signIn,
          dataDir: runtime.value.dataDir,
        }
      }
      return {
        async status(_, ctx) {
          const { hub, dataDir } = own(ctx)
          const kept = await readImportedCookies(dataDir)
          const sites = new Set(
            kept?.cookies.map(({ domain }) => registrableDomain(domain))
          )
          return {
            ...hub.status(),
            ...(kept
              ? {
                  cookies: {
                    from: `${kept.source.browserName}, ${kept.source.profileName}`,
                    at: Date.parse(kept.importedAt) || 0,
                    sites: [...sites].sort().slice(0, 500),
                  },
                }
              : {}),
          }
        },
        async remote(action, ctx) {
          const { hub, signIn } = own(ctx)
          try {
            const tabs = await hub.remote(action, signIn, ctx.abortSignal)
            own(ctx)
            return tabs
          } catch (error) {
            throw refuse(error)
          }
        },
        async code(_, ctx) {
          const { hub } = own(ctx)
          try {
            const port = await hub.start()
            return {
              ...hub.pairings.code(),
              address: `http://localhost:${port}`,
              folder: extensionFolder,
            }
          } catch {
            throw refuse(
              new Error(
                "Another program uses the port beside Smith's. Stop it, then try again."
              )
            )
          }
        },
        async forget({ id }, ctx) {
          own(ctx).hub.remove(id)
          return null
        },
        async stop({ id }, ctx) {
          own(ctx).hub.stop(id, "Stopped in Smith")
          return null
        },
        async profiles(_, ctx) {
          return own(ctx)
            .importer.profiles()
            .map(publicProfile)
            .map(({ id, browserName, name }) => ({ id, browserName, name }))
        },
        async sites({ profile }, ctx) {
          const { importer } = own(ctx)
          try {
            const { sites, warning } = await importer.sites(profile)
            return {
              sites: sites.slice(0, 2000),
              ...(warning ? { warning } : {}),
            }
          } catch (error) {
            throw refuse(error)
          }
        },
        async take({ profile, sites }, ctx) {
          const { importer, dataDir } = own(ctx)
          try {
            const read = await importer.cookies(profile, sites)
            own(ctx)
            await writeImportedCookies(dataDir, {
              version: 1,
              importedAt: new Date().toISOString(),
              source: {
                browser: read.profile.browser,
                browserName: read.profile.browserName,
                profileName: read.profile.name,
              },
              cookies: read.cookies,
            })
            return { count: read.cookies.length }
          } catch (error) {
            throw refuse(error)
          }
        },
        async drop(_, ctx) {
          await removeImportedCookieFile(own(ctx).dataDir)
          return null
        },
      }
    },
    {
      admit(_params, principal, self) {
        const { owner } = self.get(OwnerAccess, {
          callerKey: callerKeyOf(callerOfPrincipal(principal)),
        })
        const no = deny("browser: owner required", denied)
        return self.derive([owner], ([yes]) =>
          principal.kind === "person" && yes ? allow({}) : no
        )
      },
    }
  )

  host.serve(
    OwnTab,
    ({ session }) => ({
      async ask({ reason }, ctx) {
        const { hub } = now()
        if (!hub.connected)
          throw refuse(
            new Error(
              "No Chrome is connected. The owner can connect theirs in Settings → Browser."
            )
          )
        const place = await ctx.get(Workspace, { workspace: session })
        const { name } = await until(
          place.info,
          (info) => info !== undefined,
          ctx
        )
        const timeout = AbortSignal.timeout(patience)
        const bounded = withAbortSignal(timeout, ctx)
        try {
          const { address, tab } = await hub.ask(
            { session, title: name, reason },
            bounded.abortSignal ?? timeout
          )
          return { address, ...tab }
        } catch (error) {
          ctx.abortSignal?.throwIfAborted()
          throw refuse(
            timeout.aborted
              ? new Error("Nobody shared a tab within five minutes.")
              : error
          )
        }
      },
    }),
    {
      admit: ({ session }, principal, self) =>
        self.derive([], () =>
          principal.kind === "worker" && principal.session === session
            ? allow({})
            : deny("browser: the session's own agent only")
        ),
    }
  )
}
