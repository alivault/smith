import { isDeepStrictEqual } from "node:util"

import type { ModelRuntime } from "@earendil-works/pi-coding-agent"

import type { EventHub } from "../events.ts"
import type { Agents } from "./agents.ts"
import type { ModelOption } from "./items.ts"

const CATALOG_INTERVAL = 4 * 60 * 60_000
// Pi caches pi.dev for four hours, but some personalized catalogs hit the
// provider on every network refresh. Don't make one request per picker open.
const PICKER_INTERVAL = 5 * 60_000

type Result = { availableModels: ModelOption[]; errors: string[] }

export class ModelRefresh {
  readonly #models: Pick<ModelRuntime, "refresh">
  readonly #agents: Pick<Agents, "availableModels">
  readonly #hub: EventHub
  readonly #stop = new AbortController()
  #timer?: NodeJS.Timeout
  #inFlight?: { force: boolean; promise: Promise<Result> }
  // ModelRuntime.create already completed a network refresh at startup.
  #lastAttempt = Date.now()
  #errors: string[] = []

  constructor(
    models: Pick<ModelRuntime, "refresh">,
    agents: Pick<Agents, "availableModels">,
    hub: EventHub
  ) {
    this.#models = models
    this.#agents = agents
    this.#hub = hub
  }

  start() {
    this.#timer = setInterval(() => {
      void this.#run(false).catch(() => undefined)
    }, CATALOG_INTERVAL).unref()
  }

  stop() {
    clearInterval(this.#timer)
    this.#stop.abort()
  }

  async refresh(force: boolean): Promise<Result> {
    if (
      !force &&
      !this.#inFlight &&
      Date.now() - this.#lastAttempt < PICKER_INTERVAL
    )
      return {
        availableModels: this.#agents.availableModels(),
        errors: this.#errors,
      }
    return this.#run(force)
  }

  #run(force: boolean): Promise<Result> {
    const current = this.#inFlight
    if (current && (!force || current.force)) return current.promise
    // Pi cancels an earlier refresh if two overlap. Queue at most one forced
    // pass behind a normal pass, even if several clients request it.
    const promise = (
      current ? current.promise.catch(() => undefined) : Promise.resolve()
    )
      .then(() => this.#update(force))
      .finally(() => {
        if (this.#inFlight?.promise === promise) this.#inFlight = undefined
      })
    this.#inFlight = { force, promise }
    return promise
  }

  async #update(force: boolean): Promise<Result> {
    const signal = AbortSignal.any([
      this.#stop.signal,
      AbortSignal.timeout(30_000),
    ])
    signal.throwIfAborted()
    const before = this.#agents.availableModels()
    const result = await this.#models.refresh({
      allowNetwork: true,
      force,
      signal,
    })
    this.#stop.signal.throwIfAborted()
    // Error messages can contain credentials or provider response bodies.
    this.#errors = [...result.errors.keys()].filter((id) =>
      /^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(id)
    )
    this.#lastAttempt = Date.now()
    const availableModels = this.#agents.availableModels()
    if (!isDeepStrictEqual(before, availableModels)) {
      // An untargeted partial sync reaches every agent and draft, without
      // loading transcripts or changing the viewer's selection.
      this.#hub.push({ type: "state_sync", availableModels })
    }
    // Even a timed-out pass may have updated some providers.
    signal.throwIfAborted()
    return { availableModels, errors: this.#errors }
  }
}
