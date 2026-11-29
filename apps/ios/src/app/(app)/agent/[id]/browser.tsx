/**
 * The agent's browser, live (the web's Browser tab). The server sends JPEG
 * frames of the page over `/api/browser/ws`; a tap is a click, a drag
 * scrolls, and the keyboard types into the page. When the agent hands off
 * (to log in, or to solve a captcha), a banner shows its reason, and Done
 * or "I Can't" answers the agent. When the page opens a file dialog, a
 * banner picks files from Photos, the camera, or Files for it.
 */
import * as DocumentPicker from "expo-document-picker"
import { File } from "expo-file-system"
import * as ImagePicker from "expo-image-picker"
import * as Haptics from "@/lib/haptics"
import { Stack, useLocalSearchParams } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useEffect, useRef, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import { runOnJS } from "react-native-reanimated"

import { useAgentApi } from "@/lib/use-panel"
import { colors, type } from "@/ui/theme"

type Tab = { id: string; url: string; title: string }
type ViewState = {
  open: boolean
  tabs: Tab[]
  active?: string
  handoff?: { questionId: string; reason: string }
  /** The page opened a file dialog; the user answers it here. */
  fileChooser?: { multiple: boolean }
}
type Frame = { data: string; width: number; height: number }

/**
 * What the user typed as a URL: as is with a scheme; http for a local host
 * (localhost, an IP address, or a `.local` name); else https.
 */
function addressUrl(text: string) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(about|data):/i.test(text))
    return text
  const host = text.split(/[/:?#]/)[0] ?? ""
  const local =
    host === "localhost" ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.endsWith(".local") ||
    host.startsWith("[")
  return `${local ? "http" : "https"}://${text}`
}

export default function BrowserScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const api = useAgentApi(String(id))
  const socket = useRef<WebSocket | null>(null)
  const [state, setState] = useState<ViewState>()
  const [frame, setFrame] = useState<Frame>()
  const [error, setError] = useState<string>()
  const [address, setAddress] = useState("")
  const [editing, setEditing] = useState(false)
  const [typing, setTyping] = useState("")
  const [answering, setAnswering] = useState(false)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const keyboard = useRef<TextInput>(null)

  useEffect(() => {
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      const ws = new WebSocket(api.browserSocketUrl())
      socket.current = ws
      ws.onmessage = (message) => {
        let event:
          | ({ type: "state" } & ViewState)
          | ({ type: "frame" } & Frame)
          | { type: "error"; error: string }
        try {
          event = JSON.parse(String(message.data)) as typeof event
        } catch {
          return
        }
        if (event.type === "state") {
          setState(event)
          setError(undefined)
        } else if (event.type === "frame") setFrame(event)
        else setError(event.error)
      }
      ws.onclose = () => {
        if (socket.current === ws) socket.current = null
        if (!closed) retry = setTimeout(connect, 2000)
      }
    }
    connect()
    return () => {
      closed = true
      if (retry) clearTimeout(retry)
      socket.current?.close()
    }
  }, [api])

  const send = (message: Record<string, unknown>) => {
    const ws = socket.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
  }

  // Chrome runs without a window, so the page's file dialog does not show:
  // the app picks the files (photos, camera, or Files) and sends them, as
  // the web's "Choose files" button does.
  const [sendingFiles, setSendingFiles] = useState(false)
  const sendPicked = async (
    pick: () => Promise<Array<{ name: string; mimeType: string; data: string }>>
  ) => {
    setSendingFiles(true)
    try {
      const files = await pick()
      if (files.length > 0) send({ type: "files", files })
    } catch (reason) {
      Alert.alert(
        "Could not send the files",
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setSendingFiles(false)
    }
  }
  const chooseFiles = () => {
    const multiple = Boolean(state?.fileChooser?.multiple)
    const fromPhotos = (camera: boolean) =>
      sendPicked(async () => {
        if (camera) {
          const permission = await ImagePicker.requestCameraPermissionsAsync()
          if (!permission.granted)
            throw new Error("Allow camera access in Settings.")
        }
        const options: ImagePicker.ImagePickerOptions = {
          mediaTypes: ["images"],
          base64: true,
          quality: 0.9,
          allowsMultipleSelection: multiple,
        }
        const result = camera
          ? await ImagePicker.launchCameraAsync(options)
          : await ImagePicker.launchImageLibraryAsync(options)
        if (result.canceled) return []
        return result.assets.flatMap((asset, index) =>
          asset.base64
            ? [
                {
                  name: asset.fileName ?? `photo-${index + 1}.jpg`,
                  mimeType: asset.mimeType ?? "image/jpeg",
                  data: asset.base64,
                },
              ]
            : []
        )
      })
    const fromFiles = () =>
      sendPicked(async () => {
        const result = await DocumentPicker.getDocumentAsync({
          multiple,
          copyToCacheDirectory: true,
        })
        if (result.canceled) return []
        return Promise.all(
          result.assets.map(async (asset) => ({
            name: asset.name,
            mimeType: asset.mimeType ?? "application/octet-stream",
            data: await new File(asset.uri).base64(),
          }))
        )
      })
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: multiple ? "Choose Files" : "Choose a File",
        options: ["Photo Library", "Take Photo", "Files", "Cancel"],
        cancelButtonIndex: 3,
      },
      (index) => {
        if (index === 0) void fromPhotos(false)
        else if (index === 1) void fromPhotos(true)
        else if (index === 2) void fromFiles()
      }
    )
  }

  const activeTab = state?.tabs.find((tab) => tab.id === state.active)
  useEffect(() => {
    if (!editing) setAddress(activeTab?.url ?? "")
  }, [activeTab?.url, editing])

  // The frame fits the box; map a point of the box to the page.
  const scale =
    frame && box.width && box.height
      ? Math.min(box.width / frame.width, box.height / frame.height)
      : 1
  const shown = frame
    ? { width: frame.width * scale, height: frame.height * scale }
    : { width: 0, height: 0 }
  // Touch points come in the image's own coordinates, also when zoomed.
  const toPage = (x: number, y: number) => ({
    x: Math.round(x / scale),
    y: Math.round(y / scale),
  })

  const click = (x: number, y: number) => {
    if (!frame) return
    const point = toPage(x, y)
    if (point.x < 0 || point.y < 0 || point.x > frame.width) return
    if (point.y > frame.height) return
    void Haptics.selectionAsync()
    send({ type: "mouse", action: "move", ...point })
    send({ type: "mouse", action: "down", ...point, clickCount: 1 })
    send({ type: "mouse", action: "up", ...point, clickCount: 1 })
  }
  const scroll = (x: number, y: number, dx: number, dy: number) => {
    if (!frame) return
    send({
      type: "wheel",
      ...toPage(x, y),
      dx: Math.round(-dx / scale),
      dy: Math.round(-dy / scale),
    })
  }

  const tap = Gesture.Tap().onEnd((event) => {
    runOnJS(click)(event.x, event.y)
  })
  // One finger scrolls the page; when zoomed in, it moves the zoomed view.
  const pan = Gesture.Pan()
    .enabled(zoom <= 1.01)
    .minDistance(8)
    .onChange((event) => {
      runOnJS(scroll)(event.x, event.y, event.changeX, event.changeY)
    })
  const gestures = Gesture.Exclusive(pan, tap)

  const answer = (value: string) => {
    if (!state?.handoff) return
    setAnswering(true)
    void api
      .answer(state.handoff.questionId, value)
      .finally(() => setAnswering(false))
  }

  const tabMenu = () => {
    if (!state) return
    const options = [...state.tabs.map((tab) => tab.title || tab.url), "Cancel"]
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Tabs", options, cancelButtonIndex: options.length - 1 },
      (index) => {
        const tab = state.tabs[index]
        if (tab) send({ type: "switch_tab", id: tab.id })
      }
    )
  }

  return (
    <>
      <Stack.Screen options={{ title: activeTab?.title || "Browser" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="keyboard"
          accessibilityLabel="Type"
          onPress={() => keyboard.current?.focus()}
        />
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          <Stack.Toolbar.MenuAction
            icon="chevron.backward"
            onPress={() => send({ type: "back" })}
          >
            Back
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="chevron.forward"
            onPress={() => send({ type: "forward" })}
          >
            Forward
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="arrow.clockwise"
            onPress={() => send({ type: "reload" })}
          >
            Reload
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="square.on.square" onPress={tabMenu}>
            {`Tabs (${state?.tabs.length ?? 0})`}
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <View style={styles.top}>
          {state?.handoff ? (
            <View style={styles.handoff}>
              <SymbolView
                name="hand.raised.fill"
                size={18}
                tintColor={colors.orange}
              />
              <Text style={styles.handoffText}>{state.handoff.reason}</Text>
              <View style={styles.handoffButtons}>
                <Pressable
                  disabled={answering}
                  onPress={() => answer("I can't do it")}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryLabel}>I Can&apos;t</Text>
                </Pressable>
                <Pressable
                  disabled={answering}
                  onPress={() => answer("Done")}
                  style={styles.primaryButton}
                >
                  <Text style={styles.primaryLabel}>Done</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {state?.fileChooser ? (
            <View style={styles.handoff}>
              <SymbolView
                name="doc.badge.plus"
                size={18}
                tintColor={colors.tint}
              />
              <Text style={styles.handoffText}>
                The page asks for{" "}
                {state.fileChooser.multiple ? "files" : "a file"}.
              </Text>
              <View style={styles.handoffButtons}>
                <Pressable
                  disabled={sendingFiles}
                  onPress={() => send({ type: "cancel_files" })}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryLabel}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={sendingFiles}
                  onPress={chooseFiles}
                  style={styles.primaryButton}
                >
                  <Text style={styles.primaryLabel}>
                    {sendingFiles
                      ? "Sending…"
                      : `Choose ${state.fileChooser.multiple ? "Files" : "a File"}…`}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          <View style={styles.addressBar}>
            <SymbolView
              name={activeTab?.url.startsWith("https:") ? "lock.fill" : "globe"}
              size={13}
              tintColor={colors.secondaryLabel}
            />
            <TextInput
              value={address}
              onChangeText={setAddress}
              onFocus={() => setEditing(true)}
              onBlur={() => setEditing(false)}
              onSubmitEditing={() => {
                const url = address.trim()
                if (!url) return
                send({ type: "navigate", url: addressUrl(url) })
              }}
              placeholder="Search or enter address"
              placeholderTextColor={colors.tertiaryLabel}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              selectTextOnFocus
              style={styles.address}
              accessibilityLabel="Address"
            />
          </View>
        </View>
        <View
          style={styles.page}
          onLayout={(event: LayoutChangeEvent) =>
            setBox(event.nativeEvent.layout)
          }
        >
          {frame ? (
            <ScrollView
              style={StyleSheet.absoluteFill}
              contentContainerStyle={{
                width: box.width,
                height: box.height,
                alignItems: "center",
                justifyContent: "center",
              }}
              maximumZoomScale={4}
              minimumZoomScale={1}
              bouncesZoom
              centerContent
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={64}
              onScroll={(event) => setZoom(event.nativeEvent.zoomScale)}
              contentInsetAdjustmentBehavior="never"
            >
              <GestureDetector gesture={gestures}>
                <Image
                  source={{ uri: `data:image/jpeg;base64,${frame.data}` }}
                  style={{ width: shown.width, height: shown.height }}
                  fadeDuration={0}
                  accessibilityLabel="Browser page"
                />
              </GestureDetector>
            </ScrollView>
          ) : (
            <View style={styles.center}>
              {state && !state.open ? (
                <>
                  <SymbolView
                    name="safari"
                    size={44}
                    tintColor={colors.tertiaryLabel}
                  />
                  <Text style={styles.empty}>The browser is closed.</Text>
                  <Pressable
                    onPress={() => send({ type: "start" })}
                    style={styles.primaryButton}
                  >
                    <Text style={styles.primaryLabel}>Open Browser</Text>
                  </Pressable>
                </>
              ) : error ? (
                <Text style={styles.error}>{error}</Text>
              ) : (
                <ActivityIndicator />
              )}
            </View>
          )}
        </View>
        {/* A hidden field: what the user types goes to the page. */}
        <TextInput
          ref={keyboard}
          value={typing}
          onChangeText={(text) => {
            if (text.length > typing.length)
              send({ type: "text", text: text.slice(typing.length) })
            else if (text.length < typing.length)
              for (let index = text.length; index < typing.length; index += 1)
                send({ type: "key", key: "Backspace" })
            setTyping(text.slice(-64))
          }}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Backspace" && typing.length === 0)
              send({ type: "key", key: "Backspace" })
          }}
          onSubmitEditing={() => send({ type: "key", key: "Enter" })}
          submitBehavior="submit"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.hidden}
          accessibilityLabel="Type in the page"
        />
      </KeyboardAvoidingView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  top: { paddingTop: 8, gap: 8 },
  handoff: {
    marginHorizontal: 12,
    padding: 12,
    gap: 8,
    borderRadius: 12,
    backgroundColor: colors.secondaryGroupedBackground,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.orange,
  },
  handoffText: { ...type.subheadline, color: colors.label },
  handoffButtons: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  primaryButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: colors.tint,
  },
  primaryLabel: { ...type.subheadline, color: "white", fontWeight: "600" },
  secondaryButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: colors.fill,
  },
  secondaryLabel: {
    ...type.subheadline,
    color: colors.label,
    fontWeight: "600",
  },
  addressBar: {
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 10,
    height: 36,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.fill,
  },
  address: { flex: 1, ...type.subheadline, color: colors.label },
  page: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  empty: { ...type.subheadline, color: colors.secondaryLabel },
  error: { ...type.footnote, color: colors.red, marginHorizontal: 32 },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0, left: -10 },
})
