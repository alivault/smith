import { randomBytes } from "node:crypto"

import { badRequest } from "../http.ts"
import type { LinearStore, LinearTokens } from "./linear-store.ts"

const REQUEST_TIMEOUT_MS = 20_000
const REFRESH_MARGIN_MS = 5 * 60_000
export const LINEAR_SCOPES = [
  "read",
  "write",
  "app:assignable",
  "app:mentionable",
]

export function linearEndpoints() {
  const api = (
    process.env.SMITH_LINEAR_API_URL?.trim() || "https://api.linear.app"
  ).replace(/\/+$/, "")
  const app = (
    process.env.SMITH_LINEAR_APP_URL?.trim() || "https://linear.app"
  ).replace(/\/+$/, "")
  return {
    graphql: `${api}/graphql`,
    token: `${api}/oauth/token`,
    revoke: `${api}/oauth/revoke`,
    authorize: `${app}/oauth/authorize`,
  }
}

export class LinearError extends Error {
  readonly auth: boolean
  readonly status: number
  constructor(
    message: string,
    options: { auth?: boolean; status?: number } = {}
  ) {
    super(message)
    this.auth = options.auth ?? false
    this.status = options.status ?? 0
  }
}

export function linearRequestError(error: unknown) {
  if (error instanceof LinearError && error.auth)
    return badRequest(
      `Linear did not accept Smith's token (${error.message}). Connect again in Settings → Linear.`
    )
  return badRequest(error instanceof Error ? error.message : String(error))
}

export function authorizeUrl(input: {
  clientId: string
  redirectUrl: string
  state: string
}) {
  const url = new URL(linearEndpoints().authorize)
  url.searchParams.set("client_id", input.clientId)
  url.searchParams.set("redirect_uri", input.redirectUrl)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", LINEAR_SCOPES.join(","))
  url.searchParams.set("state", input.state)
  url.searchParams.set("actor", "app")
  return url.toString()
}

export function newState() {
  return randomBytes(18).toString("base64url")
}

type TokenAnswer = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  scope?: string | string[]
  error?: string
  error_description?: string
}

async function postForm(url: string, form: Record<string, string>) {
  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new LinearError(
      `Could not reach Linear: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  const text = await response.text()
  let answer: TokenAnswer = {}
  try {
    answer = text ? (JSON.parse(text) as TokenAnswer) : {}
  } catch {}
  return { response, answer, text }
}

function tokensOf(answer: TokenAnswer, now = Date.now()): LinearTokens {
  if (!answer.access_token)
    throw new LinearError("Linear did not return an access token")
  return {
    accessToken: answer.access_token,
    ...(answer.refresh_token ? { refreshToken: answer.refresh_token } : {}),
    expiresAt: now + Math.max(60, answer.expires_in ?? 86_400) * 1000,
    ...(answer.scope
      ? {
          scope: Array.isArray(answer.scope)
            ? answer.scope.join(" ")
            : answer.scope,
        }
      : {}),
  }
}

export async function exchangeCode(input: {
  clientId: string
  clientSecret: string
  code: string
  redirectUrl: string
}) {
  const { response, answer } = await postForm(linearEndpoints().token, {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUrl,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  })
  if (!response.ok)
    throw new LinearError(
      answer.error_description ??
        answer.error ??
        `Linear answered ${response.status}`,
      { status: response.status }
    )
  return tokensOf(answer)
}

export type GraphqlFetch = (
  query: string,
  variables?: Record<string, unknown>
) => Promise<unknown>

export class LinearClient {
  readonly #store: LinearStore
  #refreshing: Promise<string> | undefined

  constructor(store: LinearStore) {
    this.#store = store
  }

  get connected() {
    return this.#store.connected
  }

  async token(force = false) {
    const tokens = this.#store.data.tokens
    if (!tokens)
      throw new LinearError("Linear is not connected", { auth: true })
    if (!force && tokens.expiresAt - REFRESH_MARGIN_MS > Date.now())
      return tokens.accessToken
    this.#refreshing ??= this.#refresh(tokens).finally(() => {
      this.#refreshing = undefined
    })
    return this.#refreshing
  }

  async #refresh(tokens: LinearTokens) {
    const { clientId, clientSecret } = this.#store.data
    if (!tokens.refreshToken || !clientId || !clientSecret) {
      if (tokens.expiresAt > Date.now()) return tokens.accessToken
      throw new LinearError("The Linear token ended. Connect again.", {
        auth: true,
      })
    }
    const { response, answer } = await postForm(linearEndpoints().token, {
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    })
    if (!response.ok)
      throw new LinearError(
        answer.error_description ??
          answer.error ??
          `Linear answered ${response.status} to the token refresh`,
        { auth: response.status === 400 || response.status === 401 }
      )
    const next = tokensOf(answer)
    this.#store.update({
      tokens: {
        ...next,
        refreshToken: next.refreshToken ?? tokens.refreshToken,
      },
    })
    return next.accessToken
  }

  async revoke() {
    const token = this.#store.data.tokens?.accessToken
    if (!token) return
    await postForm(linearEndpoints().revoke, {
      token,
      token_type_hint: "access_token",
    }).catch(() => undefined)
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}) {
    try {
      return await this.#graphql<T>(await this.token(), query, variables)
    } catch (error) {
      if (!(error instanceof LinearError && error.auth)) throw error
      return this.#graphql<T>(await this.token(true), query, variables)
    }
  }

  async #graphql<T>(
    token: string,
    query: string,
    variables: Record<string, unknown>
  ): Promise<T> {
    let response: Response
    try {
      response = await fetch(linearEndpoints().graphql, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      throw new LinearError(
        `Could not reach Linear: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    const text = await response.text()
    let body: {
      data?: T
      errors?: Array<{
        message?: string
        extensions?: {
          code?: string
          type?: string
          userPresentableMessage?: string
        }
      }>
    } = {}
    try {
      body = JSON.parse(text) as typeof body
    } catch {
      throw new LinearError(`Linear answered ${response.status}`, {
        status: response.status,
        auth: response.status === 401,
      })
    }
    const first = body.errors?.[0]
    if (first) {
      const code = first.extensions?.code ?? first.extensions?.type ?? ""
      throw new LinearError(
        first.extensions?.userPresentableMessage ??
          first.message ??
          "Linear returned an error",
        {
          status: response.status,
          auth:
            response.status === 401 ||
            /AUTHENTICATION|authentication error/i.test(code),
        }
      )
    }
    if (!response.ok || body.data === undefined)
      throw new LinearError(`Linear answered ${response.status}`, {
        status: response.status,
        auth: response.status === 401,
      })
    return body.data
  }
}
