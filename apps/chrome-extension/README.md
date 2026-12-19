# Smith Chrome extension

Share a tab of your own Chrome with a Smith agent. The agent drives that tab
with its usual `browser` actions, with your logins and session. It never sees
your other tabs.

## Install and pair

1. Build: `pnpm extension` from the repo root (writes `dist/`).
2. In `chrome://extensions`, turn on Developer mode, click **Load unpacked**,
   and choose `apps/chrome-extension/dist`.
3. In Smith, open **Settings → Browser extension → Pair a new extension**.
4. In the extension's options, paste the hub URL, type the code, and click
   **Pair**. The hub keeps a hash of the token; the extension keeps the token.

## Use

An agent asks with `browser` `use_user_tab`. Smith shows a card, and the
popup of the Smith icon lists the agent. Go to the tab, open the popup, and
choose the agent (or **Any agent that asks**). The icon shows `ON` while an
agent controls the tab, and Chrome shows its debugging bar. **Stop sharing**
in the popup, **Stop** in Smith, closing the tab, or closing Chrome's bar
ends it; the agent gets the reason.

## Remote tab sharing

Off by default. Use HTTPS for the hub (HTTP only on loopback).

1. In the desktop extension's **Options → Remote tab sharing**, click
   **Turn on**, then **Generate pairing code**. Enter the eight digits in
   Smith on your phone, not in chat. Each code works once for two minutes
   and allows five attempts. Pair each app or browser separately.
2. When an agent asks for a tab, select this Chrome on the phone. Check
   the agent, title and site origin before you confirm. Refresh if the tab
   changed or the list is more than a minute old. You can always use the
   desktop toolbar instead.
3. Stop as above. To revoke every device and stop current remote shares,
   click **Turn off and revoke all**. Pairing Chrome with another hub also
   resets access. Forgetting a device on the phone only clears its local key.

Trust the hub and each paired device: they can see titles and origins of
eligible tabs during a request, and can grant access to your logged-in tab.
The agent can read the shared page, navigate and open tabs until stopped.
The list excludes incognito, internal pages, the hub origin and loading tabs.
It uses `tabs` for metadata and `webNavigation` to verify the top document,
including same-URL reloads. No host permissions or injected scripts are needed.
Chrome stores hashes of device tokens locally, not codes or tab lists.

## How it works

- `src/tab-session.ts`: a CDP endpoint for one tab and the tabs it opens,
  over `chrome.debugger` (adapted from the Playwright extension, see NOTICE).
- `src/hub-client.ts`: one WebSocket to the hub (`/api/browser/extension`),
  pairing, reconnects, the shares.
- Hub: `apps/smith/server/src/services/browser-extension.ts`. Agent side:
  `apps/smith/server/src/services/user-tab.ts` (Playwright `connectOverCDP`
  on the agent's machine; for a remote machine the hub dials it over SSH).

## Checks

- `pnpm check` (also runs from the repo root): types, unit tests, build.
- `pnpm e2e`: opens Chrome for Testing with a temp profile and the unpacked
  extension, pairs, shares a tab from the popup, drives it, and stops it.
