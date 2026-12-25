// Linear's app-user OAuth flow and the small GraphQL surface used by the
// Smith Next bridge. Adapted from Smith's linear-api.ts and linear.ts.
import { randomUUID } from "node:crypto"
import { authorize } from "./http.mjs"
import { validId, secret } from "./store.mjs"

export function client(storage, options) {
  const request = options.fetch ?? globalThis.fetch
  async function post(path, fields, token) {
    let status
    try {
      const response = await request(`https://api.linear.app/${path}`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        headers: token
          ? {
              "content-type": "application/json",
              authorization: `Bearer ${token}`,
            }
          : { "content-type": "application/x-www-form-urlencoded" },
        body: token
          ? JSON.stringify(fields)
          : new URLSearchParams(fields).toString(),
      })
      status = response.status
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error()
      }
      if (path === "oauth/revoke") {
        await response.body?.cancel()
        return
      }
      let size = 0
      const chunks = []
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > 2097152) throw new Error()
        chunks.push(chunk)
      }
      const value = JSON.parse(Buffer.concat(chunks).toString("utf8"))
      if (!token) return value
      if (value.errors?.length || !value.data) {
        if (
          value.errors?.some((error) =>
            /authentication/i.test(
              error.extensions?.code ?? error.extensions?.type ?? ""
            )
          )
        )
          status = 401
        throw new Error()
      }
      return value.data
    } catch {
      // Never echo OAuth bodies, headers, network exceptions or GraphQL errors.
      throw Object.assign(
        new Error(
          status === 401
            ? "Linear authentication failed."
            : "Linear request failed."
        ),
        { auth: status === 401 }
      )
    }
  }
  async function exchange(settings, fields) {
    const data = await post("oauth/token", {
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      ...fields,
    })
    const seconds = data?.expires_in ?? 86400
    if (
      !secret(data?.access_token) ||
      !Number.isSafeInteger(seconds) ||
      seconds <= 0 ||
      seconds > 31536000 ||
      (data.refresh_token != null && !secret(data.refresh_token))
    )
      throw new Error("Invalid Linear token response.")
    return {
      access: data.access_token,
      refresh: data.refresh_token ?? fields.refresh_token,
      expiresAt: Date.now() + seconds * 1000,
    }
  }
  async function login() {
    const settings = storage.config()
    if (!settings) throw new Error("Create a private smith-linear.json first.")
    if (storage.current())
      throw new Error("Log out of the current Linear account first.")
    const { code, redirect, verifier } = await authorize(settings, options)
    await storage.exclusive(async () => {
      if (
        storage.current() ||
        JSON.stringify(settings) !== JSON.stringify(storage.config())
      )
        throw new Error("Linear configuration changed during login.")
      const tokens = await exchange(settings, {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
      })
      const { viewer, organization } = await post(
        "graphql",
        { query: "query SmithWorkspace { viewer { id } organization { id } }" },
        tokens.access
      )
      if (!validId(viewer?.id) || !validId(organization?.id))
        throw new Error("Invalid Linear identity.")
      if (
        storage.current() ||
        JSON.stringify(storage.config()) !== JSON.stringify(settings)
      )
        throw new Error("Linear configuration changed during login.")
      storage.save({
        ...tokens,
        clientId: settings.clientId,
        install: randomUUID(),
        organizationId: organization.id,
        appUserId: viewer.id,
      })
    })
  }
  async function logout() {
    const current = await storage.exclusive(() => {
      const previous = storage.current()
      if (previous) storage.save(undefined)
      return previous
    })
    if (!current) return true
    try {
      await post("oauth/revoke", {
        token: current.refresh ?? current.access,
        token_type_hint: current.refresh ? "refresh_token" : "access_token",
      })
      return true
    } catch {
      return false
    }
  }
  let rotating
  async function token(previous, force = false) {
    if (!force && previous.expiresAt > Date.now() + 300000) return previous
    if (!previous.refresh) {
      if (!force && previous.expiresAt > Date.now()) return previous
      throw new Error("Reconnect Linear.")
    }
    rotating ??= storage
      .exclusive(async () => {
        const saved = storage.current(),
          config = storage.config()
        if (
          !saved ||
          saved.install !== previous.install ||
          config?.clientId !== saved.clientId
        )
          throw new Error("Linear account changed.")
        if (saved.access !== previous.access) return saved
        const next = {
          ...saved,
          ...(await exchange(config, {
            grant_type: "refresh_token",
            refresh_token: saved.refresh,
          })),
        }
        if (JSON.stringify(storage.current()) !== JSON.stringify(saved))
          throw new Error("Linear account changed.")
        storage.save(next)
        return next
      })
      .finally(() => {
        rotating = undefined
      })
    return rotating
  }
  async function graphql(query, variables, retryRead = false) {
    const saved = storage.current()
    if (!saved || storage.config()?.clientId !== saved.clientId)
      throw new Error("Linear is disconnected.")
    const send = async (current) => {
      if (
        current.install !== saved.install ||
        storage.current()?.install !== saved.install
      )
        throw new Error("Linear account changed.")
      const result = await post("graphql", { query, variables }, current.access)
      if (storage.current()?.install !== saved.install)
        throw new Error("Linear account changed.")
      return result
    }
    const current = await token(saved)
    try {
      return await send(current)
    } catch (error) {
      if (!retryRead || !error.auth) throw error
      return send(await token(current, true))
    }
  }
  async function issue(id) {
    if (!validId(id)) throw new Error("Invalid issue ID.")
    const { issue } = await graphql(
      `
        query SmithIssue($id: String!) {
          issue(id: $id) {
            id
            identifier
            title
            description
            url
            team {
              id
              key
              name
            }
            project {
              id
              name
            }
            comments(first: 50) {
              nodes {
                body
                createdAt
                user {
                  displayName
                  name
                }
                botActor {
                  name
                }
                externalUser {
                  name
                }
              }
            }
          }
        }
      `,
      { id },
      true
    )
    if (
      !validId(issue?.id) ||
      !validId(issue.identifier) ||
      ![issue.id, issue.identifier].includes(id) ||
      !validId(issue.team?.id) ||
      (issue.project && !validId(issue.project.id))
    )
      throw new Error("Invalid Linear issue.")
    const text = (s, max = 256) =>
      typeof s === "string" ? s.slice(0, max) : ""
    const named = (value) => ({ id: value.id, name: text(value.name) })
    const url = text(issue.url, 1024)
    return {
      id: issue.id,
      identifier: issue.identifier,
      title: text(issue.title, 1024),
      description: text(issue.description, 32000),
      url: /^https:\/\/linear\.app\/[\w-]+\/issue\/[\w-]+(?:\/[\w%-]+)?$/.test(
        url
      )
        ? url
        : "",
      team: { ...named(issue.team), key: text(issue.team.key) },
      project: issue.project ? named(issue.project) : null,
      comments: (Array.isArray(issue.comments?.nodes)
        ? issue.comments.nodes
        : []
      )
        .slice(0, 50)
        .map((c) => ({
          body: text(c?.body, 4096),
          createdAt: text(c?.createdAt),
          author: text(
            c?.user?.displayName ||
              c?.user?.name ||
              c?.botActor?.name ||
              c?.externalUser?.name
          ),
        })),
    }
  }
  async function activity(
    sessionId,
    { type, body },
    { ephemeral = false } = {}
  ) {
    if (
      !validId(sessionId) ||
      !["thought", "response", "elicitation", "error"].includes(type) ||
      typeof body !== "string" ||
      !body.trim() ||
      body.length > 32000
    )
      throw new Error("Invalid Linear activity.")
    const data = await graphql(
      `
        mutation SmithActivity($input: AgentActivityCreateInput!) {
          agentActivityCreate(input: $input) {
            success
          }
        }
      `,
      {
        input: {
          agentSessionId: sessionId,
          content: { type, body },
          ...(ephemeral === true ? { ephemeral: true } : {}),
        },
      }
    )
    if (data.agentActivityCreate?.success !== true)
      throw new Error("Linear did not confirm the activity.")
  }
  return { login, logout, issue, activity }
}
