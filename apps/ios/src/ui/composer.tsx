/**
 * The message composer: attachments, slash commands and skills, the model
 * and thinking menus, context usage, and Send. While the agent works, Send
 * queues a follow-up (touch and hold for Steer), and with an empty field
 * the button is Stop.
 */
import * as DocumentPicker from "expo-document-picker"
import { FileSystemUploadType, uploadAsync } from "expo-file-system/legacy"
import * as Haptics from "@/lib/haptics"
import { Image } from "expo-image"
import * as ImagePicker from "expo-image-picker"
import { SymbolView } from "expo-symbols"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import type { AgentApi, StreamingBehavior } from "@/lib/agent-api"
import {
  addLineComment,
  clearLineComments,
  messageWithComments,
  useLineComments,
} from "@/lib/line-comments"
import { useScreenKeyCommands } from "@/lib/key-commands"
import { isOfflineError } from "@/lib/offline-prompts"
import type {
  ContextUsage,
  ModelOption,
  PromptImage,
  SkillOption,
} from "@/lib/types"

import { ComposerComments } from "./line-comments"
import { Menu, type MenuItem } from "./menu"
import { colors, type } from "./theme"

const MAX_IMAGES = 8

export type Command = {
  name: string
  description: string
  skill?: string
}

export const BUILTIN_COMMANDS: Command[] = [
  {
    name: "compact",
    description: "Summarize the conversation to make the context smaller",
  },
  { name: "clone", description: "Copy the conversation into a new agent" },
  { name: "fork", description: "Start a new agent from an earlier message" },
  {
    name: "tree",
    description: "Go to an earlier point in the conversation tree",
  },
  { name: "rename", description: "Rename the agent" },
  { name: "archive", description: "Archive the agent" },
  { name: "hide-thinking", description: "Hide thinking blocks" },
  { name: "show-thinking", description: "Show thinking blocks" },
]

function commandsFor(skills: SkillOption[], hideThinking: boolean) {
  return [
    ...BUILTIN_COMMANDS.filter((command) =>
      hideThinking
        ? command.name !== "hide-thinking"
        : command.name !== "show-thinking"
    ),
    ...skills.map((skill) => ({
      name: `skill:${skill.name}`,
      description: skill.description ?? "Skill",
      skill: skill.name,
    })),
  ]
}

export function modelLabel(model?: ModelOption) {
  return model?.name ?? model?.id ?? "Model"
}

export function thinkingLabel(level?: string) {
  if (!level) return "Thinking"
  return level === "off"
    ? "No thinking"
    : level[0]!.toUpperCase() + level.slice(1)
}

export function Composer({
  api,
  agentPath,
  working,
  disabled,
  model,
  thinkingLevel,
  availableModels,
  availableThinkingLevels,
  availableSkills,
  contextUsage,
  hideThinking,
  presetText,
  onPresetUsed,
  onSent,
  onCommand,
  onOffline,
}: {
  api: AgentApi
  /** The agent: its line comments go with the message. */
  agentPath: string
  working: boolean
  disabled?: boolean
  model?: ModelOption
  thinkingLevel?: string
  availableModels: ModelOption[]
  availableThinkingLevels: string[]
  availableSkills: SkillOption[]
  contextUsage?: ContextUsage
  hideThinking: boolean
  /** Text to put into the field one time (a fork, a tree jump). */
  presetText?: string
  onPresetUsed?: () => void
  onSent?: () => void
  onCommand: (name: string, args: string) => void
  /**
   * Keep a prompt that could not go out because the phone or the machine
   * is offline; it goes out when the machine is back.
   */
  onOffline?: (message: string, images: PromptImage[]) => void
}) {
  const [text, setText] = useState("")
  const [images, setImages] = useState<PromptImage[]>([])
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(0)

  useEffect(() => {
    if (presetText === undefined) return
    setText(presetText)
    onPresetUsed?.()
  }, [presetText, onPresetUsed])

  const comments = useLineComments(agentPath)
  const hasContent =
    text.trim().length > 0 || images.length > 0 || comments.length > 0
  const showStop = working && !hasContent

  const commands = useMemo(
    () => commandsFor(availableSkills, hideThinking),
    [availableSkills, hideThinking]
  )
  const slashQuery = /^\/([^\s]*)$/.exec(text)?.[1]
  const suggestions =
    slashQuery === undefined
      ? []
      : commands
          .filter((command) =>
            command.name.toLowerCase().includes(slashQuery.toLowerCase())
          )
          .slice(0, 8)

  const send = async (behavior?: StreamingBehavior) => {
    if (!hasContent || sending) return
    const message = text.trim()
    // A typed command, like "/compact focus on the API".
    const command = /^\/([a-z-]+)(?:\s+([\s\S]*))?$/.exec(message)
    if (
      command &&
      images.length === 0 &&
      comments.length === 0 &&
      BUILTIN_COMMANDS.some((builtin) => builtin.name === command[1])
    ) {
      setText("")
      onCommand(command[1]!, command[2]?.trim() ?? "")
      return
    }
    const sentImages = images
    const sentComments = comments
    const prompt = messageWithComments(message, sentComments)
    clearLineComments(agentPath)
    setSending(true)
    setText("")
    setImages([])
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    try {
      await api.prompt(
        prompt,
        sentImages,
        working ? (behavior ?? "followUp") : undefined
      )
      onSent?.()
    } catch (reason) {
      if (onOffline && isOfflineError(reason)) {
        onOffline(prompt, sentImages)
        return
      }
      setText(message)
      setImages(sentImages)
      for (const comment of sentComments) {
        const { id: _id, ...rest } = comment
        addLineComment(agentPath, rest)
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      Alert.alert(
        "Could not send",
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setSending(false)
    }
  }

  const stop = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    await api.abort().catch(() => undefined)
  }

  // ⌘Return sends (Return in the field makes a new line); with an empty
  // field it puts the focus there, like the web's Control+Return. Esc
  // stops the turn.
  const inputRef = useRef<TextInput>(null)
  useScreenKeyCommands("composer", [
    {
      id: "composer.send",
      title: hasContent
        ? working
          ? "Queue Message"
          : "Send Message"
        : "Write a Message",
      input: "return",
      group: "Agent",
      run: () => {
        if (hasContent) void send()
        else inputRef.current?.focus()
      },
    },
    ...(working
      ? [
          {
            id: "composer.stop",
            title: "Stop",
            input: "escape",
            modifiers: [],
            group: "Agent",
            run: () => void stop(),
          },
        ]
      : []),
  ])

  const addImages = (assets: ImagePicker.ImagePickerAsset[]) => {
    const added = assets.flatMap((asset) =>
      asset.base64
        ? [
            {
              mimeType: asset.mimeType ?? "image/jpeg",
              data: asset.base64,
              uri: asset.uri,
            },
          ]
        : []
    )
    setImages((current) => [...current, ...added].slice(0, MAX_IMAGES))
  }

  const pickPhotos = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: MAX_IMAGES - images.length,
      base64: true,
      quality: 0.8,
    })
    if (!result.canceled) addImages(result.assets)
  }

  const takePhoto = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) {
      Alert.alert("No Camera Access", "Allow camera access in Settings.")
      return
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      base64: true,
      quality: 0.8,
    })
    if (!result.canceled) addImages(result.assets)
  }

  // Files go to the Mac (`/api/upload`); the message gets their paths, so
  // the agent reads them with its tools, as in the web app.
  const pickFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
    })
    if (result.canceled) return
    setUploading((count) => count + result.assets.length)
    const paths: string[] = []
    for (const asset of result.assets) {
      try {
        const response = await uploadAsync(
          api.uploadUrl(asset.name),
          asset.uri,
          {
            httpMethod: "POST",
            uploadType: FileSystemUploadType.BINARY_CONTENT,
            headers: { "content-type": "application/octet-stream" },
          }
        )
        const body = JSON.parse(response.body) as {
          path?: string
          error?: string
        }
        if (!body.path) throw new Error(body.error ?? "Upload failed")
        paths.push(body.path)
      } catch (reason) {
        Alert.alert(
          `Could not attach ${asset.name}`,
          reason instanceof Error ? reason.message : String(reason)
        )
      } finally {
        setUploading((count) => count - 1)
      }
    }
    if (paths.length)
      setText((current) => {
        const separator = !current || /\s$/.test(current) ? "" : "\n"
        return `${current}${separator}${paths.join("\n")}\n`
      })
  }

  const attachItems: MenuItem[] = [
    {
      title: "Photo Library",
      icon: "photo.on.rectangle",
      onPress: () => void pickPhotos(),
    },
    { title: "Take Photo", icon: "camera", onPress: () => void takePhoto() },
    { title: "Files", icon: "folder", onPress: () => void pickFiles() },
    {
      title: "Commands and Skills",
      icon: "slash.circle",
      onPress: () => setText("/"),
    },
  ]

  const providers = [
    ...new Set(availableModels.map((option) => option.provider ?? "")),
  ]
  const modelItems: MenuItem[] = providers.map((provider) => ({
    title: provider || "Models",
    inline: providers.length < 4,
    items: availableModels
      .filter((option) => (option.provider ?? "") === provider)
      .map((option) => ({
        title: option.name ?? option.id,
        checked: option.id === model?.id && option.provider === model?.provider,
        onPress: () =>
          void api
            .setModel(option.provider ?? "", option.id)
            .catch((reason: unknown) =>
              Alert.alert("Could not change the model", String(reason))
            ),
      })),
  }))
  const thinkingItems: MenuItem[] = availableThinkingLevels.map((level) => ({
    title: thinkingLabel(level),
    checked: level === thinkingLevel,
    onPress: () => void api.setThinking(level).catch(() => undefined),
  }))
  const percent =
    typeof contextUsage?.percent === "number"
      ? Math.round(contextUsage.percent)
      : undefined

  return (
    <View style={styles.wrap}>
      {suggestions.length > 0 ? (
        <View style={styles.suggestions}>
          {suggestions.map((command) => (
            <Pressable
              key={command.name}
              style={({ pressed }) => [
                styles.suggestion,
                pressed && styles.pressed,
              ]}
              onPress={() => {
                if (command.skill) setText(`/skill:${command.skill} `)
                else {
                  setText("")
                  onCommand(command.name, "")
                }
              }}
            >
              <Text style={styles.suggestionName}>/{command.name}</Text>
              <Text style={styles.suggestionText} numberOfLines={1}>
                {command.description}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.controls}>
        {availableModels.length > 0 ? (
          <Menu items={modelItems} title="Model">
            <View style={styles.chip}>
              <SymbolView
                name="cpu"
                size={13}
                tintColor={colors.secondaryLabel}
              />
              <Text style={styles.chipText} numberOfLines={1}>
                {modelLabel(model)}
              </Text>
            </View>
          </Menu>
        ) : null}
        {availableThinkingLevels.length > 0 ? (
          <Menu items={thinkingItems} title="Thinking">
            <View style={styles.chip}>
              <SymbolView
                name="brain"
                size={13}
                tintColor={colors.secondaryLabel}
              />
              <Text style={styles.chipText}>
                {thinkingLabel(thinkingLevel)}
              </Text>
            </View>
          </Menu>
        ) : null}
        {percent !== undefined ? (
          <Menu
            title={`${percent}% of the context is used`}
            items={[
              {
                title: "Compact Now",
                icon: "arrow.down.right.and.arrow.up.left",
                onPress: () => onCommand("compact", ""),
              },
            ]}
          >
            <View style={styles.chip}>
              <SymbolView
                name="gauge.with.dots.needle.33percent"
                size={13}
                tintColor={percent > 80 ? colors.orange : colors.secondaryLabel}
              />
              <Text style={styles.chipText}>{percent}%</Text>
            </View>
          </Menu>
        ) : null}
      </View>

      <ComposerComments agentPath={agentPath} />

      {images.length > 0 || uploading > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.attachments}
        >
          {images.map((image, index) => (
            <View key={`${image.uri}-${index}`}>
              <Image source={{ uri: image.uri }} style={styles.thumb} />
              <Pressable
                style={styles.removeThumb}
                hitSlop={8}
                onPress={() =>
                  setImages((current) =>
                    current.filter((_, at) => at !== index)
                  )
                }
                accessibilityLabel="Remove image"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={20}
                  tintColor={colors.gray}
                />
              </Pressable>
            </View>
          ))}
          {uploading > 0 ? (
            <View style={[styles.thumb, styles.uploading]}>
              <Text style={styles.chipText}>Uploading…</Text>
            </View>
          ) : null}
        </ScrollView>
      ) : null}

      <View style={styles.bar}>
        <Menu items={attachItems} style={styles.attach}>
          <View
            style={styles.attachButton}
            accessibilityLabel="Attach"
            accessibilityRole="button"
          >
            <SymbolView
              name="plus"
              size={18}
              weight="semibold"
              tintColor={colors.label}
            />
          </View>
        </Menu>
        <View style={styles.field}>
          <TextInput
            ref={inputRef}
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={working ? "Queue a follow-up" : "Message"}
            placeholderTextColor={colors.tertiaryLabel}
            multiline
            editable={!disabled}
            accessibilityLabel="Message"
            testID="composer-input"
          />
          {showStop ? (
            <Pressable
              onPress={() => void stop()}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Stop"
              testID="stop"
              style={styles.button}
            >
              <SymbolView
                name="stop.circle.fill"
                size={32}
                tintColor={colors.label}
              />
            </Pressable>
          ) : working ? (
            <Menu
              longPress
              title="Send while the agent works"
              items={[
                {
                  title: "Steer Now",
                  icon: "arrow.turn.down.right",
                  onPress: () => void send("steer"),
                },
                {
                  title: "Queue as Follow-up",
                  icon: "text.line.last.and.arrowtriangle.forward",
                  onPress: () => void send("followUp"),
                },
              ]}
            >
              <SendButton
                enabled={hasContent && !disabled}
                onPress={() => void send("followUp")}
              />
            </Menu>
          ) : (
            <SendButton
              enabled={hasContent && !disabled && !sending}
              onPress={() => void send()}
            />
          )}
        </View>
      </View>
    </View>
  )
}

function SendButton({
  enabled,
  onPress,
}: {
  enabled: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!enabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Send"
      testID="send"
      style={styles.button}
    >
      <SymbolView
        name="arrow.up.circle.fill"
        size={32}
        tintColor={enabled ? colors.tint : colors.quaternaryLabel}
      />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 6, gap: 6 },
  suggestions: {
    marginHorizontal: 12,
    backgroundColor: colors.secondaryBackground,
    borderRadius: 16,
    overflow: "hidden",
  },
  suggestion: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  pressed: { backgroundColor: colors.fill },
  suggestionName: {
    ...type.subheadline,
    fontWeight: "600",
    color: colors.label,
  },
  suggestionText: { ...type.footnote, color: colors.secondaryLabel },
  controls: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 12,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: colors.tertiaryFill,
    maxWidth: 180,
  },
  chipText: { ...type.footnote, color: colors.secondaryLabel },
  attachments: { gap: 10, paddingHorizontal: 12, paddingTop: 8 },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: colors.tertiaryFill,
  },
  uploading: { alignItems: "center", justifyContent: "center", width: 96 },
  removeThumb: { position: "absolute", top: -6, right: -6 },
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  attach: { marginBottom: 2 },
  attachButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.tertiaryFill,
    alignItems: "center",
    justifyContent: "center",
  },
  field: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: colors.secondaryBackground,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    paddingLeft: 16,
    paddingRight: 4,
    minHeight: 44,
  },
  input: {
    ...type.body,
    color: colors.label,
    flex: 1,
    maxHeight: 160,
    paddingTop: 11,
    paddingBottom: 11,
  },
  button: { paddingBottom: 5, paddingLeft: 6 },
})
