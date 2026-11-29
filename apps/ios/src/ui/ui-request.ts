/**
 * The dialogs that the server asks for (`extension_ui_request`): notify,
 * confirm, select, input, and the steps of a provider login. The answer
 * goes back with `POST /api/ui/:id`.
 */
import * as WebBrowser from "expo-web-browser"
import { ActionSheetIOS, Alert } from "react-native"

import type { UiRequest } from "@/lib/types"
import type { BannerMessage } from "./banner"

/** Show a dialog that the server asks for, and send the answer back. */
export function showUiRequest(
  request: UiRequest,
  respond: (id: string, body: Record<string, unknown>) => void,
  setBanner: (message: BannerMessage) => void
) {
  const title = request.title ?? "Smith"
  const options = (request.options ?? []).map((option) =>
    typeof option === "string"
      ? { value: option, label: option }
      : { value: option.value, label: option.label ?? option.value }
  )
  switch (request.method) {
    case "notify":
      setBanner({
        text: request.message ?? request.title ?? "",
        kind:
          request.notifyType === "error"
            ? "error"
            : request.notifyType === "warning"
              ? "warning"
              : request.notifyType === "success"
                ? "success"
                : "info",
      })
      return
    case "confirm":
      Alert.alert(title, request.message, [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => respond(request.id, { confirmed: false }),
        },
        { text: "OK", onPress: () => respond(request.id, { confirmed: true }) },
      ])
      return
    case "select":
    case "auth_select":
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title,
          ...(request.message ? { message: request.message } : {}),
          options: [...options.map((option) => option.label), "Cancel"],
          cancelButtonIndex: options.length,
        },
        (index) => {
          const option = options[index]
          respond(
            request.id,
            option ? { value: option.value } : { cancelled: true }
          )
        }
      )
      return
    case "auth":
      if (request.authUrl) void WebBrowser.openBrowserAsync(request.authUrl)
      Alert.prompt(
        title,
        request.message ??
          "Finish the sign-in in the browser, then paste the code if one is shown.",
        [
          {
            text: "Cancel",
            style: "cancel",
            onPress: () => respond(request.id, { cancelled: true }),
          },
          {
            text: "Done",
            onPress: (value?: string) =>
              respond(request.id, value ? { value } : { confirmed: true }),
          },
        ]
      )
      return
    default:
      Alert.prompt(
        title,
        request.message,
        [
          {
            text: "Cancel",
            style: "cancel",
            onPress: () => respond(request.id, { cancelled: true }),
          },
          {
            text: "OK",
            onPress: (value?: string) =>
              respond(request.id, { value: value ?? "" }),
          },
        ],
        "plain-text",
        request.prefill ?? ""
      )
  }
}
