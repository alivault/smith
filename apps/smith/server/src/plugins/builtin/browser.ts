/**
 * The `browser` extension: a durable browser for the agent.
 *
 * Each conversation has its own Chrome context. Its cookies and local storage
 * survive restarts (a file per conversation), and its open tabs are kept in
 * the `smith.browser` document, so they open again after a restart.
 *
 * With `use_user_tab`, the agent drives a tab in the user's own Chrome
 * instead (`services/user-tab.ts`, through the Smith Chrome extension), with
 * the same actions, until `release_user_tab`. The document notes it
 * (`userTab`), so a lost tab is an error and never a silent switch back to
 * the agent's own browser.
 */
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"

import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context"
import type { ImageContent } from "@earendil-works/pi-ai"
import Type from "typebox"
import { resizeImage } from "@earendil-works/pi-coding-agent"
import {
  defineDoc,
  defineExtension,
  defineTool,
  type ConversationId,
  type DocumentReader,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable"

import type { SmithPlugin, SmithPluginServices } from "../contract.ts"
import {
  agentIdOf,
  answerQuestionIn,
  askAndWait,
  BrowserManager,
  clip,
  errorResult,
  findLocalUrls,
  formatSnapshot,
  json,
  QuestionsDoc,
  StringEnum,
  textResult,
  type AgentBrowser,
  type BrowserTab,
  type QuestionsState,
  type SavedDownload,
} from "../toolkit.ts"

export type BrowserState = {
  tabs: BrowserTab[]
  active?: string
  updatedAt: number
  /** The agent drives a tab of the user (`use_user_tab`). */
  userTab?: { title: string; url: string; since: number }
}

export const BrowserDoc = defineDoc<BrowserState>({
  kind: "smith.browser",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ tabs: [], updatedAt: 0 }),
})

export const browserStateProvider = {
  kinds: ["smith.browser"],
  async read(
    reader: DocumentReader,
    conversationId: ConversationId,
    context: Context
  ) {
    const state = await reader.snapshot(BrowserDoc, conversationId, context)
    return state && state.tabs.length > 0 ? json(state) : undefined
  },
}

/** A page script may never settle; give up after this time. */
const EVAL_TIMEOUT_MS = 60_000

/**
 * Wait for `work`, but stop when `signal` aborts. Browser calls do not take a
 * signal, and a page script that never settles must not block an abort.
 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined) {
  if (!signal) return work
  if (signal.aborted)
    return Promise.reject(signal.reason ?? new Error("Aborted"))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("Aborted"))
    signal.addEventListener("abort", onAbort, { once: true })
    work.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort)
    })
  })
}

class BrowserTimeout extends Error {}

/** Reject when `work` takes longer than `ms`. */
function withTimeout<T>(work: Promise<T>, ms: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BrowserTimeout(message)), ms)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

/** Actions that work on a tab of the user, as on the agent's own browser. */
const USER_TAB_ACTIONS = new Set([
  "open",
  "snapshot",
  "click",
  "fill",
  "type",
  "press",
  "select",
  "check",
  "uncheck",
  "hover",
  "scroll",
  "upload",
  "screenshot",
  "eval",
  "tabs",
  "switch_tab",
  "close_tab",
])

/** Wait until `read` gives a value, for at most `ms`. */
async function waitFor<T>(read: () => Promise<T | undefined>, ms: number) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value !== undefined || Date.now() > deadline) return value
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export function createBrowserExtension(smith: SmithPluginServices) {
  /** The tab of the user, for an agent in user-tab mode. */
  const withUserTab = async (
    api: ToolExecutionApi,
    context: Context,
    action: string,
    work: (browser: AgentBrowser) => Promise<ToolExecutionResult>
  ): Promise<ToolExecutionResult> => {
    const services = await smith.ready(context)
    const conversation = Number(api.conversationId)
    const lost = (reason: string) =>
      errorResult(
        `The user's tab is not shared with you any more: ${reason}. Call use_user_tab to ask again, but only if the user wants it; or call release_user_tab to go back to your own browser. Do not use your own browser for this work unless the user agrees.`
      )
    if (!USER_TAB_ACTIONS.has(action))
      return errorResult(
        action === "handoff"
          ? "You drive the user's own tab: the user sees it. Ask the user with ask_user when you need them."
          : "You drive the user's tab. Call release_user_tab to stop, then close your own browser."
      )
    const userTabs = services.userTabs
    if (!userTabs) return errorResult("The user's tab is not available here")
    if (!userTabs.attachment(conversation))
      return lost(
        userTabs.endReason(conversation) ??
          "the share ended (for example, Smith restarted)"
      )
    const signal = context.abortSignal
    try {
      const driver = await untilAborted(userTabs.driver(conversation), signal)
      return await untilAborted(work(driver), signal)
    } catch (error) {
      if (signal?.aborted) throw error
      if (!userTabs.attachment(conversation))
        return lost(userTabs.endReason(conversation) ?? "the share ended")
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  }

  const withBrowser = async (
    api: ToolExecutionApi,
    context: Context,
    action: string,
    work: (
      browser: AgentBrowser,
      tabs: BrowserTab[]
    ) => Promise<ToolExecutionResult>
  ): Promise<ToolExecutionResult> => {
    const services = await smith.ready(context)
    const state = await api.snapshot(BrowserDoc, api.conversationId, context)
    if (state?.userTab)
      return withUserTab(api, context, action, (browser) => work(browser, []))
    if (!services.browser) return errorResult("The browser is not available")
    const signal = context.abortSignal
    try {
      const result = await untilAborted(
        work(services.browser, state?.tabs ?? []),
        signal
      )
      const conversation = Number(api.conversationId)
      await services.browser.persist(conversation).catch(() => undefined)
      const tabs = await services.browser.tabs(conversation)
      await api.commit(async (tx) => {
        const draft = await tx.doc(BrowserDoc, api.conversationId)
        draft.tabs = json(tabs.tabs)
        if (tabs.active) draft.active = tabs.active
        else delete draft.active
        draft.updatedAt = Date.now()
      }, context)
      return result
    } catch (error) {
      if (signal?.aborted) throw error
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  }

  type Args = {
    action: string
    url?: string | undefined
    new_tab?: boolean | undefined
    ref?: number | undefined
    selector?: string | undefined
    text?: string | undefined
    value?: string | undefined
    full_page?: boolean | undefined
    expression?: string | undefined
    id?: string | undefined
    paths?: string[] | undefined
  }
  type Action = (
    browser: AgentBrowser,
    tabs: BrowserTab[],
    args: Args,
    api: ToolExecutionApi,
    context: Context
  ) => Promise<ToolExecutionResult>

  const open: Action = async (browser, tabs, args, api) => {
    if (!args.url) throw new Error("open needs url")
    const url = /^\w+:\/\//.test(args.url) ? args.url : `https://${args.url}`
    const { id, page } = await browser.open(
      Number(api.conversationId),
      tabs,
      url,
      Boolean(args.new_tab)
    )
    const snapshot = await browser.snapshot(page)
    // A local address: the user can see the page in the Preview too.
    const local = findLocalUrls(url)[0]
    if (local) {
      const services = await smith.ready()
      const agentId = agentIdOf(api.conversationId)
      const cwd = services.agents.has(agentId)
        ? services.agents.meta(agentId).cwd
        : undefined
      if (cwd)
        void services.preview
          .announce(
            api.conversationId,
            cwd,
            local,
            { kind: "browser" },
            BACKGROUND_CONTEXT
          )
          .catch(() => undefined)
    }
    return textResult(`Tab ${id}: ${clip(formatSnapshot(snapshot), 30_000)}`)
  }

  const snapshot: Action = async (browser, tabs, _args, api) => {
    const { page } = await browser.page(Number(api.conversationId), tabs)
    return textResult(
      clip(formatSnapshot(await browser.snapshot(page)), 30_000)
    )
  }

  const act: Action = async (browser, tabs, args, api) => {
    const { page } = await browser.page(Number(api.conversationId), tabs)
    const action = args.action
    const locator =
      args.ref !== undefined
        ? page.locator(`[data-smith-ref="${args.ref}"]`)
        : args.selector
          ? page.locator(args.selector).first()
          : args.text
            ? page.getByText(args.text, { exact: false }).first()
            : undefined
    const timeout = 15_000
    switch (action) {
      case "scroll":
        await page.mouse.wheel(0, args.value === "up" ? -800 : 800)
        break
      case "press":
        if (locator) await locator.press(args.value ?? "Enter", { timeout })
        else await page.keyboard.press(args.value ?? "Enter")
        break
      default: {
        if (!locator) throw new Error("Give ref, selector, or text")
        if (action === "click") await locator.click({ timeout })
        else if (action === "fill")
          await locator.fill(args.value ?? "", { timeout })
        else if (action === "type")
          await locator.pressSequentially(args.value ?? "", { timeout })
        else if (action === "select")
          await locator.selectOption(args.value ?? "", { timeout })
        else if (action === "check") await locator.check({ timeout })
        else if (action === "uncheck") await locator.uncheck({ timeout })
        else if (action === "hover") await locator.hover({ timeout })
      }
    }
    await page
      .waitForLoadState("domcontentloaded", { timeout: 10_000 })
      .catch(() => undefined)
    await page
      .waitForLoadState("networkidle", { timeout: 3000 })
      .catch(() => undefined)
    const downloads = downloadNotes(
      await browser.takeDownloads(Number(api.conversationId))
    )
    return textResult(
      `Done: ${action}.\n${downloads}${clip(formatSnapshot(await browser.snapshot(page)), 30_000)}`
    )
  }

  /** Upload files: on a file input, or on the button that opens a dialog. */
  const upload: Action = async (browser, tabs, args, api) => {
    const paths = (args.paths ?? []).map((path) =>
      path.startsWith("~/") ? join(homedir(), path.slice(2)) : path
    )
    if (paths.length === 0) throw new Error("upload needs paths")
    for (const path of paths) {
      if (!isAbsolute(path)) throw new Error(`Give an absolute path: ${path}`)
      if (!existsSync(path)) throw new Error(`No such file: ${path}`)
    }
    const conversation = Number(api.conversationId)
    const { page } = await browser.page(conversation, tabs)
    const target =
      args.ref !== undefined
        ? page.locator(`[data-smith-ref="${args.ref}"]`)
        : args.selector
          ? page.locator(args.selector).first()
          : args.text
            ? page.getByText(args.text, { exact: false }).first()
            : page.locator('input[type="file"]').first()
    await browser.upload(conversation, page, target, paths, 15_000)
    await page
      .waitForLoadState("networkidle", { timeout: 3000 })
      .catch(() => undefined)
    return textResult(
      `Uploaded ${paths.length === 1 ? "1 file" : `${paths.length} files`}.\n${clip(formatSnapshot(await browser.snapshot(page)), 30_000)}`
    )
  }

  /**
   * The model API refuses an image larger than 8000 px, and larger than
   * 2000 px when a request has many images. That error comes back on every
   * later turn, because the image stays in the history. So a full-page
   * screenshot is cut into parts of at most SHOT_PART_PX, and each image is
   * fitted to 2000 px and 4.5 MB.
   *
   * The model gets each shot at CSS size (1280 px wide for the agent's
   * browser), as the page's coordinates are. The browser renders at 2x, and
   * the 2x shot goes to `originals`, for the user's image viewer.
   */
  const SHOT_PART_PX = 2000
  const SHOT_MAX_PARTS = 4

  const fitShot = async (shot: {
    css: Buffer
    device?: Buffer | undefined
  }): Promise<ImageContent> => {
    const png = shot.css
    let image: ImageContent = {
      type: "image",
      mimeType: "image/png",
      data: png.toString("base64"),
    }
    let resized = false
    try {
      const fitted = await resizeImage(png, "image/png")
      if (fitted?.wasResized) {
        image = { type: "image", mimeType: fitted.mimeType, data: fitted.data }
        resized = true
      }
    } catch {
      // Send the original image.
    }
    const original = shot.device ?? (resized ? png : undefined)
    if (original)
      await smith.originals?.keep(image, {
        bytes: original,
        mimeType: "image/png",
      })
    return image
  }

  /**
   * A shot at CSS size for the model and, on a page with a device scale
   * factor above 1, one at device size for the user.
   */
  const takeShot = async (
    page: Awaited<ReturnType<AgentBrowser["page"]>>["page"],
    options: Parameters<typeof page.screenshot>[0],
    scaled: boolean
  ) => {
    const css = await page.screenshot({ ...options, scale: "css" })
    const device =
      scaled && smith.originals
        ? await page
            .screenshot({ ...options, scale: "device" })
            .catch(() => undefined)
        : undefined
    return { css, device }
  }

  const screenshot: Action = async (browser, tabs, args, api) => {
    const { page } = await browser.page(Number(api.conversationId), tabs)
    const shots: Array<{ css: Buffer; device?: Buffer | undefined }> = []
    const ratio = Number(
      await page.evaluate("window.devicePixelRatio").catch(() => 1)
    )
    const scaled = ratio > 1
    let note = ""
    if (args.full_page) {
      const size = (await page.evaluate(
        "({ width: document.documentElement.clientWidth, height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0) })"
      )) as { width: number; height: number }
      const height = Math.max(1, Math.ceil(size.height))
      const width = Math.max(1, Math.ceil(size.width))
      const parts = Math.min(SHOT_MAX_PARTS, Math.ceil(height / SHOT_PART_PX))
      for (let i = 0; i < parts; i++) {
        const y = i * SHOT_PART_PX
        shots.push(
          await takeShot(
            page,
            {
              fullPage: true,
              type: "png",
              clip: {
                x: 0,
                y,
                width,
                height: Math.min(SHOT_PART_PX, height - y),
              },
            },
            scaled
          )
        )
      }
      if (parts > 1) {
        note = ` (page ${width}x${height} px, in ${parts} parts of ${SHOT_PART_PX} px from the top)`
      }
      if (height > parts * SHOT_PART_PX) {
        note += `. Only the top ${parts * SHOT_PART_PX} px are shown: scroll and take viewport screenshots to see the rest`
      }
    } else {
      shots.push(await takeShot(page, { type: "png" }, scaled))
    }
    const images = await Promise.all(shots.map(fitShot))
    const first = images[0]
    return {
      output: [
        { type: "text", text: `Screenshot of ${page.url()}${note}` },
        ...images,
      ],
      details: {
        kind: "image",
        title: page.url(),
        data: first ? `data:${first.mimeType};base64,${first.data}` : "",
      },
    }
  }

  const evaluate: Action = async (browser, tabs, args, api) => {
    if (!args.expression) throw new Error("eval needs expression")
    const { page } = await browser.page(Number(api.conversationId), tabs)
    const value = (await withTimeout(
      page.evaluate(`(async () => (${args.expression}))()`),
      EVAL_TIMEOUT_MS,
      `The expression did not finish in ${EVAL_TIMEOUT_MS / 1000} seconds`
    )) as unknown
    return textResult(
      clip(JSON.stringify(value, null, 2) ?? "undefined", 30_000)
    )
  }

  const tabList: Action = async (browser, tabs, args, api) => {
    const conversation = Number(api.conversationId)
    await browser.session(conversation, tabs)
    if (args.action === "switch_tab") {
      if (!args.id) throw new Error("switch_tab needs id")
      await browser.switchTab(conversation, args.id)
    }
    if (args.action === "close_tab") {
      if (!args.id) throw new Error("close_tab needs id")
      await browser.closeTab(conversation, args.id)
    }
    const now = await browser.tabs(conversation)
    return textResult(
      now.tabs.length
        ? now.tabs
            .map(
              (tab) =>
                `${tab.id === now.active ? "*" : " "} ${tab.id} ${tab.title} — ${tab.url}`
            )
            .join("\n")
        : "No open tabs."
    )
  }

  /**
   * Let the user use the browser, for example to log in, and wait until the
   * user answers. The Browser tab of the web client shows the page live and
   * sends the user's clicks and keys to it. The wait is a question, so the
   * agent shows that it needs the user, and a notification goes out.
   */
  const handoff: Action = async (browser, tabs, args, api, context) => {
    const reason = args.text?.trim()
    if (!reason) throw new Error("handoff needs text: what the user should do")
    if (!(browser instanceof BrowserManager))
      throw new Error("handoff works only in your own browser")
    const conversation = Number(api.conversationId)
    await browser.session(conversation, tabs)
    const end = browser.startHandoff(conversation, {
      questionId: api.callId,
      reason,
    })
    try {
      const question = await askAndWait(api, context, {
        prompt: reason,
        kind: "choice",
        options: [{ label: "Done" }, { label: "I can't do it" }],
        allowOther: true,
        browser: true,
      })
      if (question.cancelled || !question.answer)
        return textResult("The user closed the handoff without an answer.", {
          isError: true,
          details: { questionId: question.id, status: "cancelled" },
        })
      const answer = question.answer.text
      const page = await browser.activePage(conversation)
      const now = page
        ? `\n${clip(formatSnapshot(await browser.snapshot(page.page)), 30_000)}`
        : ""
      return textResult(`The user answered: ${answer}${now}`, {
        details: {
          questionId: question.id,
          status: "answered",
          answer: { text: answer, via: question.answer.via },
        },
      })
    } finally {
      end()
    }
  }

  const close: Action = async (browser, _tabs, _args, api) => {
    if (!(browser instanceof BrowserManager))
      throw new Error("close works only in your own browser")
    await browser.closeSession(Number(api.conversationId))
    return textResult("The browser is closed. Its cookies are saved.")
  }

  const setUserTab = (
    api: ToolExecutionApi,
    context: Context,
    userTab: BrowserState["userTab"]
  ) =>
    api.commit(async (tx) => {
      const draft = await tx.doc(BrowserDoc, api.conversationId)
      if (userTab) draft.userTab = json(userTab)
      else delete draft.userTab
      draft.updatedAt = Date.now()
    }, context)

  /**
   * Ask the user for a tab of their own Chrome, and wait until they share
   * one with the Smith extension, deny, or answer in chat. The wait is a
   * question, so the web shows a card and a notification goes out.
   */
  const useUserTab = async (
    args: Args,
    api: ToolExecutionApi,
    context: Context
  ): Promise<ToolExecutionResult> => {
    const reason = args.text?.trim()
    if (!reason)
      return errorResult(
        "use_user_tab needs text: why you need a tab of the user's Chrome"
      )
    const services = await smith.ready(context)
    const userTabs = services.userTabs
    if (!userTabs) return errorResult("The user's tab is not available here")
    const conversation = Number(api.conversationId)
    if (!userTabs.attachment(conversation)) {
      const agentId = agentIdOf(api.conversationId)
      const title =
        services.agents.list({}).find((agent) => agent.id === agentId)?.title ??
        agentId
      const asking = askAndWait(api, context, {
        prompt: reason,
        kind: "choice",
        options: [{ label: "Deny" }],
        userTab: true,
      })
      // The request shows in the extension after the card is there, so
      // a share always finds the question to answer.
      await waitFor(async () => {
        const state = await api.snapshot(
          QuestionsDoc,
          api.conversationId,
          context
        )
        return state?.items[api.callId]
      }, 5000)
      const cancel = userTabs.ask(
        { conversationId: conversation, agentId, title, reason },
        () => {
          void services.documents
            .update(
              QuestionsDoc,
              api.conversationId,
              (state) =>
                answerQuestionIn(
                  state as QuestionsState,
                  api.callId,
                  "Shared",
                  "ui"
                ),
              BACKGROUND_CONTEXT
            )
            .catch(() => undefined)
        }
      )
      let question: Awaited<typeof asking>
      try {
        question = await asking
      } finally {
        cancel()
      }
      if (!userTabs.attachment(conversation)) {
        if (question.cancelled || !question.answer)
          return textResult("The request for a tab was closed.", {
            isError: true,
            details: { questionId: question.id, status: "cancelled" },
          })
        const answer = question.answer.text
        return textResult(
          answer === "Deny"
            ? "The user denied the request: do not use the user's tab."
            : `The user did not share a tab, and answered: ${answer}`,
          {
            isError: answer === "Deny",
            details: {
              questionId: question.id,
              status: "answered",
              answer: { text: answer, via: question.answer.via },
            },
          }
        )
      }
    }
    const attachment = userTabs.attachment(conversation)!
    // A page evaluation can hang even after Chrome disconnects. Bound the
    // first read, not the user's time to decide whether to share the tab.
    const current = () =>
      userTabs.attachment(conversation)?.since === attachment.since
    const ended = new AbortController()
    const unwatch = userTabs.watch(conversation, () => {
      if (!current()) ended.abort(new Error("The tab is no longer shared"))
    })
    const signal = context.abortSignal
      ? AbortSignal.any([context.abortSignal, ended.signal])
      : ended.signal
    try {
      await setUserTab(api, context, { ...attachment.tab, since: Date.now() })
      signal.throwIfAborted()
      const driver = await untilAborted(userTabs.driver(conversation), signal)
      const { page } = await driver.page()
      signal.throwIfAborted()
      // Access is already granted. The initial snapshot is a convenience,
      // not a condition of the grant. Stop and unshare still cancel it.
      const snapshot = await untilAborted(
        withTimeout(
          driver.snapshot(page),
          5_000,
          "The first page snapshot timed out"
        ),
        signal
      ).catch((error: unknown) => {
        if (!(error instanceof BrowserTimeout) || signal.aborted || !current())
          throw error
        userTabs.logSlowRead(conversation)
        return undefined
      })
      const preview = snapshot
        ? clip(formatSnapshot(snapshot), 30_000)
        : "The first snapshot was slow. The tab is still shared. Do not ask to share again. Try a targeted read or screenshot instead."
      return textResult(
        `The user shared a tab of their Chrome. Your browser actions now go to this tab (u1), with the user's logins, until you call release_user_tab. Act only as the user asked.\n${preview}`,
        { details: { questionId: api.callId, status: "answered" } }
      )
    } catch (error) {
      if (current())
        userTabs.stop(conversation, "The initial tab read was interrupted")
      if (context.abortSignal?.aborted) throw error
      return errorResult(
        `The user shared a tab, but it did not answer: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      unwatch()
    }
  }

  /** Stop using the user's tab: back to the agent's own browser. */
  const releaseUserTab = async (
    api: ToolExecutionApi,
    context: Context
  ): Promise<ToolExecutionResult> => {
    const services = await smith.ready(context)
    services.userTabs?.stop(
      Number(api.conversationId),
      "The agent let go of the tab"
    )
    await setUserTab(api, context, undefined)
    return textResult(
      "You let go of the user's tab. Your browser actions go to your own browser again."
    )
  }

  const ACT = [
    "click",
    "fill",
    "type",
    "press",
    "select",
    "check",
    "uncheck",
    "hover",
    "scroll",
  ]
  const ACTIONS: Record<string, Action> = {
    open,
    snapshot,
    ...Object.fromEntries(ACT.map((name) => [name, act])),
    upload,
    screenshot,
    eval: evaluate,
    tabs: tabList,
    switch_tab: tabList,
    close_tab: tabList,
    handoff,
    close,
  }
  const ACTION_NAMES = [
    ...Object.keys(ACTIONS),
    "use_user_tab",
    "release_user_tab",
  ]

  const browserTool = defineTool({
    name: "browser",
    // Actions share pages, so a round that uses them runs in order.
    executionMode: "sequential",
    description: [
      "Your own browser; logins and cookies persist. Actions:",
      "open (url, new_tab: open a page and read it: title, headings, numbered interactive elements, text); snapshot (read the page again);",
      "click, fill (replace the text of a field with value), type (add the keys of value), press (a key, e.g. Enter), select, check, uncheck, hover, scroll (value: down or up): target with ref (from the last snapshot), selector (CSS), or text; returns the new snapshot;",
      "upload (paths: absolute paths; target the file input or its button; default: the first file input);",
      "screenshot (full_page); eval (a JavaScript expression; returns its JSON value); tabs, switch_tab (id), close_tab (id);",
      "handoff (text: what the user must do, e.g. log in or solve a captcha; the user uses your browser live, and the call waits for the answer; only when you cannot go on);",
      "close (cookies stay).",
      "use_user_tab (text: why): ask to drive a tab in the user's own Chrome, with the user's logins and session, through the Smith extension. Use it only when the user asked for it or agreed, for sites where the user is logged in; never to get around a login of your own browser. The call waits until the user shares a tab or denies. Then the actions above go to that tab (open navigates it; new_tab opens a tab next to it) until release_user_tab (back to your own browser). If the user stops sharing, the actions fail: do not go on in your own browser unless the user agrees.",
    ].join(" "),
    parameters: Type.Object({
      action: StringEnum(ACTION_NAMES),
      url: Type.Optional(Type.String()),
      new_tab: Type.Optional(Type.Boolean()),
      ref: Type.Optional(Type.Number()),
      selector: Type.Optional(Type.String()),
      text: Type.Optional(Type.String()),
      value: Type.Optional(Type.String()),
      full_page: Type.Optional(Type.Boolean()),
      expression: Type.Optional(Type.String()),
      id: Type.Optional(Type.String({ description: "A tab ID" })),
      paths: Type.Optional(
        Type.Array(Type.String(), { description: "Files to upload" })
      ),
    }),
    async execute(args, api, context) {
      const action = String(args.action)
      const services = await smith.ready(context)
      if (action === "use_user_tab") {
        const denied = await services.agents.actionDenied(
          api.conversationId,
          "browser.user_tab"
        )
        if (denied) return denied
        return useUserTab({ ...args, action }, api, context)
      }
      if (action === "release_user_tab") return releaseUserTab(api, context)
      const run = ACTIONS[action]
      if (!run) return errorResult(`Unknown action: ${action}`)
      const denied =
        action === "eval"
          ? await services.agents.actionDenied(
              api.conversationId,
              "browser.eval"
            )
          : ACT.includes(action) || action === "upload"
            ? await services.agents.actionDenied(
                api.conversationId,
                "browser.act"
              )
            : undefined
      if (denied) return denied
      return withBrowser(api, context, action, (browser, tabs) =>
        run(browser, tabs, { ...args, action }, api, context)
      )
    },
  })

  return defineExtension({ name: "browser", tools: [browserTool] })
}

/** Lines that tell the agent where its downloads went, or "". */
export function downloadNotes(downloads: SavedDownload[]) {
  return downloads
    .map((download) =>
      "path" in download
        ? `Downloaded: ${download.path}\n`
        : `Download of ${download.name} failed: ${download.error}\n`
    )
    .join("")
}

export const browserPlugin: SmithPlugin = {
  manifest: {
    id: "browser",
    title: "Browser",
    version: "1.0.0",
  },
  contribute(contributions) {
    contributions.extension(createBrowserExtension(contributions.services))
    contributions.state(browserStateProvider)
  },
}
