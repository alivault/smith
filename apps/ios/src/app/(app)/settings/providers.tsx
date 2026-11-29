/**
 * The model providers of the shown machine: log in to a subscription
 * (OAuth), save an API key, or log out. The login runs on the server; it
 * asks for its steps (open a page, type a code, pick an option) with UI
 * requests on this screen's event stream, like a conversation.
 */
import { Stack } from "expo-router"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  View,
} from "react-native"
import { SymbolView } from "expo-symbols"

import { apiPost, buildUrl } from "@/lib/api"
import * as Haptics from "@/lib/haptics"
import { useServer } from "@/lib/server"
import { settingsApi, useServerValue, type Provider } from "@/lib/settings"
import { openEventStream } from "@/lib/sse"
import type { UiRequest } from "@/lib/types"
import { Banner, type BannerMessage } from "@/ui/banner"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors } from "@/ui/theme"
import { showUiRequest } from "@/ui/ui-request"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

export default function ProvidersScreen() {
  const { server, installId } = useServer()
  const context = `ios-${installId}-settings`
  const api = useMemo(() => settingsApi(server, context), [server, context])
  const load = useCallback(() => api.providers(), [api])
  const { value, error, reload } = useServerValue(load)
  const [busy, setBusy] = useState<string>()
  const [banner, setBanner] = useState<BannerMessage>()

  // The login's dialogs come on this context's event stream.
  useEffect(() => {
    if (!server) return
    const respond = (id: string, body: Record<string, unknown>) =>
      void apiPost(server, `/api/ui/${encodeURIComponent(id)}`, body).catch(
        () => undefined
      )
    const stream = openEventStream({
      url: () => buildUrl(server, "/events", { context }),
      resume: false,
      onEvent: (data) => {
        const event = data as { type?: string }
        if (event.type === "extension_ui_request")
          showUiRequest(event as UiRequest, respond, setBanner)
      },
    })
    return () => stream.close()
  }, [server, context])

  const run = async (
    provider: Provider,
    work: () => Promise<unknown>,
    done: string
  ) => {
    setBusy(provider.id)
    try {
      await work()
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      setBanner({ text: done, kind: "success" })
      await reload()
    } catch (reason) {
      const text = errorText(reason)
      if (!/cancel/i.test(text)) Alert.alert("Could Not Change", text)
    } finally {
      setBusy(undefined)
    }
  }

  const askKey = (provider: Provider) =>
    Alert.prompt(
      provider.name,
      "Paste the API key. Smith keeps it in the Pi auth file on the server.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Save",
          onPress: (key?: string) => {
            if (!key?.trim()) return
            void run(
              provider,
              () => api.setApiKey(provider.id, key.trim()),
              `Saved the key for ${provider.name}`
            )
          },
        },
      ],
      "secure-text"
    )

  const login = (provider: Provider) =>
    void run(
      provider,
      () => api.login(provider.id),
      `Logged in to ${provider.name}`
    )

  const logout = (provider: Provider) =>
    Alert.alert(
      `Log Out of ${provider.name}?`,
      "Smith removes the saved credentials from the server.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Log Out",
          style: "destructive",
          onPress: () =>
            void run(
              provider,
              () => api.logout(provider.id),
              `Logged out of ${provider.name}`
            ),
        },
      ]
    )

  const choose = (provider: Provider) => {
    if (!provider.configured) {
      if (provider.authType === "api_key") askKey(provider)
      else login(provider)
      return
    }
    const again =
      provider.authType === "api_key" ? "Replace Key" : "Log In Again"
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: provider.name,
        options: [again, "Log Out", "Cancel"],
        destructiveButtonIndex: 1,
        cancelButtonIndex: 2,
      },
      (index) => {
        if (index === 0 && provider.authType === "api_key") askKey(provider)
        else if (index === 0) login(provider)
        if (index === 1) logout(provider)
      }
    )
  }

  const row = (provider: Provider) => (
    <GroupRow
      key={provider.id}
      iconNode={
        busy === provider.id ? (
          <ActivityIndicator size="small" />
        ) : (
          <View style={styles.icon}>
            <SymbolView
              name={provider.configured ? "checkmark.circle.fill" : "circle"}
              size={20}
              tintColor={
                provider.configured ? colors.green : colors.tertiaryLabel
              }
            />
          </View>
        )
      }
      title={provider.name}
      detail={provider.configured ? "Configured" : undefined}
      disabled={Boolean(busy)}
      onPress={() => choose(provider)}
    />
  )

  const oauth = value?.oauthProviders ?? []
  const keys = value?.apiKeyProviders ?? []
  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: "Providers" }} />
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
      >
        {!value ? (
          error ? (
            <GroupSection>
              <GroupRow
                icon="exclamationmark.triangle"
                iconColor={colors.orange}
                title="Could not load the providers"
                subtitle={error}
              />
            </GroupSection>
          ) : (
            <ActivityIndicator style={styles.loading} />
          )
        ) : (
          <>
            <GroupSection
              header="Subscriptions"
              footer="A login opens the provider's page. Come back to Smith when it is done; some providers ask for a code."
            >
              {oauth.map(row)}
            </GroupSection>
            <GroupSection header="API Keys">{keys.map(row)}</GroupSection>
          </>
        )}
      </ScrollView>
      <Banner message={banner} onHide={() => setBanner(undefined)} />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  loading: { marginTop: 40 },
  icon: { width: 24, alignItems: "center" },
})
