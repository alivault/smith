/**
 * A terminal of the Smith server: xterm.js in a WebView
 * (`terminal-html.generated.ts`), and the server's terminal WebSocket
 * (`/api/terminal/<id>/ws`) in React Native. It is the same protocol as
 * the web's terminal panel (`apps/smith/src/features/smith/terminal-panel.tsx`):
 *
 * - `POST /api/terminal { clientKey, cols, rows }` opens (or finds) the
 *   terminal of a key: a shell tab, or `job:<id>` for a background job.
 * - The socket sends `ready`, `output` (with a seq), `reset`, `exit`, and
 *   `error`; the app sends `input` (with an input seq), `resize`, `focus`,
 *   and `ping`. After a reconnect, `lastSeq` replays what the app missed.
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react"
import { StyleSheet, useColorScheme, View, type ViewStyle } from "react-native"
import { WebView, type WebViewMessageEvent } from "react-native-webview"

import { apiPost, buildUrl } from "@/lib/api"

import { TERMINAL_HTML } from "./terminal-html.generated"

export type TerminalStatus =
  | { state: "connecting" }
  | { state: "open"; label?: string; cwd?: string; shell?: string }
  | { state: "exited"; exitCode: number }
  | { state: "error"; message: string }

export type TerminalHandle = {
  /** Send text as if typed (the accessory keys, paste). */
  input: (data: string) => void
  focus: () => void
  blur: () => void
  setFontSize: (size: number) => void
  clear: () => void
  /** End the shell on the server (`/api/terminal/<id>/close`). */
  close: () => Promise<void>
}

type ServerEvent =
  | {
      type: "ready"
      id: string
      cwd: string
      shell: string
      nextInputSeq: number
      replayUntilSeq: number
      label?: string
      jobId?: string
    }
  | { type: "output"; data: string; seq: number }
  | { type: "input_ack"; inputSeq: number }
  | { type: "pong" }
  | { type: "reset"; reason: string; firstSeq: number; nextSeq: number }
  | { type: "exit"; exitCode: number; signal?: number }
  | { type: "error"; error: string }

type Props = {
  server: string
  /** The viewer context and the agent of the terminal scope. */
  query: Record<string, string>
  /** `job:<id>` for a job, or a key of the app's own shell tab. */
  clientKey: string
  readOnly?: boolean
  fontSize?: number
  /** Ctrl is on: the next typed letter becomes a control character. */
  ctrl?: boolean
  onCtrlUsed?: () => void
  onStatus?: (status: TerminalStatus) => void
  style?: ViewStyle
}

/** A viewer ID for this app, so the server sizes the terminal for it. */
const VIEWER = `ios-${Math.random().toString(36).slice(2, 10)}`

function controlChar(data: string) {
  if (data.length !== 1) return data
  const code = data.toUpperCase().charCodeAt(0)
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64)
  if (data === " ") return "\x00"
  return data
}

export const TerminalView = forwardRef<TerminalHandle, Props>(
  function TerminalView(
    {
      server,
      query,
      clientKey,
      readOnly = false,
      fontSize = 12,
      ctrl = false,
      onCtrlUsed,
      onStatus,
      style,
    },
    ref
  ) {
    const scheme = useColorScheme()
    const webRef = useRef<WebView>(null)
    const socketRef = useRef<WebSocket | null>(null)
    const terminalId = useRef<string | undefined>(undefined)
    const ready = useRef(false)
    const pending = useRef<string[]>([])
    const outputBuffer = useRef("")
    const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined
    )
    const lastSeq = useRef<number | undefined>(undefined)
    const inputSeq = useRef(1)
    const size = useRef({ cols: 80, rows: 24 })
    const ctrlRef = useRef(ctrl)
    ctrlRef.current = ctrl
    const statusRef = useRef(onStatus)
    statusRef.current = onStatus
    const ctrlUsedRef = useRef(onCtrlUsed)
    ctrlUsedRef.current = onCtrlUsed
    const [, setConnected] = useState(false)

    const toPage = useCallback((message: Record<string, unknown>) => {
      const script = `window.smith && window.smith(${JSON.stringify(message)});true;`
      if (!ready.current) {
        pending.current.push(script)
        return
      }
      webRef.current?.injectJavaScript(script)
    }, [])

    const write = useCallback(
      (data: string) => {
        outputBuffer.current += data
        if (flushTimer.current) return
        flushTimer.current = setTimeout(() => {
          flushTimer.current = undefined
          const chunk = outputBuffer.current
          outputBuffer.current = ""
          if (chunk) toPage({ type: "write", data: chunk })
        }, 16)
      },
      [toPage]
    )

    const sendSocket = useCallback((message: Record<string, unknown>) => {
      const socket = socketRef.current
      if (socket && socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify(message))
    }, [])

    const input = useCallback(
      (data: string) => {
        if (readOnly) return
        sendSocket({ type: "input", data, inputSeq: inputSeq.current })
        inputSeq.current += 1
      },
      [readOnly, sendSocket]
    )

    useImperativeHandle(
      ref,
      () => ({
        input,
        focus: () => toPage({ type: "focus" }),
        blur: () => toPage({ type: "blur" }),
        setFontSize: (value: number) =>
          toPage({ type: "fontSize", size: value }),
        clear: () => toPage({ type: "clear" }),
        close: async () => {
          const id = terminalId.current
          if (!id) return
          await apiPost(
            server,
            `/api/terminal/${encodeURIComponent(id)}/close`,
            {},
            query
          )
        },
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [input, toPage, server, JSON.stringify(query)]
    )

    useEffect(() => {
      toPage({ type: "fontSize", size: fontSize })
    }, [fontSize, toPage])

    useEffect(() => {
      toPage({ type: "theme", dark: scheme !== "light" })
    }, [scheme, toPage])

    useEffect(() => {
      toPage({ type: "readOnly", value: readOnly })
    }, [readOnly, toPage])

    // Open the terminal, then its socket; connect again after a drop.
    useEffect(() => {
      let disposed = false
      let retry: ReturnType<typeof setTimeout> | undefined
      let ping: ReturnType<typeof setInterval> | undefined
      let exited = false

      const connect = (id: string) => {
        if (disposed) return
        const url = buildUrl(
          server.replace(/^http/, "ws"),
          `/api/terminal/${encodeURIComponent(id)}/ws`,
          {
            ...query,
            viewer: VIEWER,
            ...(lastSeq.current !== undefined
              ? { lastSeq: String(lastSeq.current) }
              : {}),
          }
        )
        const socket = new WebSocket(url)
        socketRef.current = socket
        socket.onopen = () => {
          setConnected(true)
          sendSocket({ type: "resize", ...size.current })
          ping = setInterval(() => sendSocket({ type: "ping" }), 25_000)
        }
        socket.onmessage = (message) => {
          let event: ServerEvent
          try {
            event = JSON.parse(String(message.data)) as ServerEvent
          } catch {
            return
          }
          switch (event.type) {
            case "ready":
              inputSeq.current = event.nextInputSeq
              statusRef.current?.({
                state: "open",
                ...(event.label ? { label: event.label } : {}),
                cwd: event.cwd,
                shell: event.shell,
              })
              break
            case "output":
              lastSeq.current = event.seq
              write(event.data)
              break
            case "reset":
              lastSeq.current = event.firstSeq - 1
              toPage({ type: "reset" })
              break
            case "exit":
              exited = true
              statusRef.current?.({ state: "exited", exitCode: event.exitCode })
              break
            case "error":
              statusRef.current?.({ state: "error", message: event.error })
              break
          }
        }
        socket.onclose = () => {
          setConnected(false)
          if (ping) clearInterval(ping)
          if (socketRef.current === socket) socketRef.current = null
          if (disposed || exited) return
          statusRef.current?.({ state: "connecting" })
          retry = setTimeout(() => connect(id), 1500)
        }
      }

      void (async () => {
        statusRef.current?.({ state: "connecting" })
        try {
          const created = await apiPost<{ id: string; label?: string }>(
            server,
            "/api/terminal",
            { clientKey, ...size.current },
            query
          )
          if (disposed) return
          terminalId.current = created.id
          connect(created.id)
        } catch (reason) {
          statusRef.current?.({
            state: "error",
            message: reason instanceof Error ? reason.message : String(reason),
          })
        }
      })()

      return () => {
        disposed = true
        if (retry) clearTimeout(retry)
        if (ping) clearInterval(ping)
        socketRef.current?.close()
        socketRef.current = null
      }
      // The query is an object; its JSON is the dependency.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [server, clientKey, JSON.stringify(query), sendSocket, toPage, write])

    const onMessage = (event: WebViewMessageEvent) => {
      let message: {
        type?: string
        data?: string
        cols?: number
        rows?: number
      }
      try {
        message = JSON.parse(event.nativeEvent.data) as typeof message
      } catch {
        return
      }
      if (message.type === "ready") {
        ready.current = true
        for (const script of pending.current)
          webRef.current?.injectJavaScript(script)
        pending.current = []
      }
      if (
        (message.type === "ready" || message.type === "resize") &&
        message.cols &&
        message.rows
      ) {
        size.current = { cols: message.cols, rows: message.rows }
        sendSocket({ type: "resize", ...size.current })
      }
      if (message.type === "input" && typeof message.data === "string") {
        let data = message.data
        if (ctrlRef.current) {
          data = controlChar(data)
          ctrlUsedRef.current?.()
        }
        input(data)
      }
    }

    return (
      <View style={[styles.wrap, style]}>
        <WebView
          ref={webRef}
          source={{ html: TERMINAL_HTML }}
          originWhitelist={["*"]}
          onMessage={onMessage}
          style={styles.web}
          scrollEnabled={false}
          bounces={false}
          hideKeyboardAccessoryView
          keyboardDisplayRequiresUserAction={false}
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          javaScriptEnabled
          onLoadEnd={() => {
            // The page posts `ready` itself; this covers a reload.
            toPage({ type: "theme", dark: scheme !== "light" })
          }}
        />
      </View>
    )
  }
)

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: "hidden" },
  web: { flex: 1, backgroundColor: "transparent" },
})
