# App Store listing

The text for App Store Connect. The app is the native iOS client of Smith
(`apps/ios-swift`). The screenshots come from the simulator in the demo
(see the README, "App Store screenshots").

## Name

**Smith Agents** (the name of the app record in App Store Connect).

## URLs

- Privacy policy: https://smith.aliabbas.net/privacy
- Support: https://smith.aliabbas.net/support
- Marketing: https://smith.aliabbas.net

## Copyright

2026 Ali Abbas

## Subtitle (30 characters at most)

- **Your coding agents, anywhere** (29)
- Other choices: "Run coding agents from iPhone" (28), "Coding agents in your pocket" (28).

## Promotional text (170 characters at most)

Follow your coding agents from your iPhone: read their work as it streams, answer their
questions, review the changes, and send the next task. Try the built-in demo.

## Description

Smith runs AI coding agents on your own computer. This app connects to your Smith server, so
you can follow and steer your agents when you are away from your desk.

- See all agents by project, with the ones that work or wait for you at the top.
- Read each conversation as it streams: Markdown, code, and every tool call.
- Answer an agent's question with one tap.
- Send a new task or a follow-up, with photos.
- Review the changes: the Git status, the diff of each file, and the commit history.
- Browse the agent's files, with Markdown and image previews, and make small edits.
- See the agent's plan, its context window, and your usage limits.
- Get a notification when an agent finishes or needs you.

The app needs a Smith server, which you install on your Mac or Linux computer with npm
(`npm install -g @alivault/smith`). Connect over your local network or Tailscale. Your code and
your conversations stay on your computer: the app talks only to your own server.

No server yet? Tap Try the Demo to see the app with sample projects and agents.

## Keywords (100 characters at most)

`coding agent,AI agent,AI coding,developer tools,git,diff,code review,LLM,remote,self-hosted,terminal` (100)

No names of other companies' products (App Review guideline 2.3.7).

## Category

- Primary: **Developer Tools**
- Secondary: Productivity

## Age rating

All answers "None" or "No":

- Cartoon or realistic violence, sexual content, nudity, profanity, horror, drugs, alcohol,
  tobacco, mature themes, gambling, contests: None.
- Medical or treatment information: None.
- Unrestricted web access: No. (The app shows only the user's own server; dev server previews
  load pages that the user's own computer serves.)
- User-generated content shared with others: No.
- Messaging or chat with other people: No.
- Result: **4+**.

## App Privacy

**Data collection: "No, we do not collect data from this app."** The developer receives no
data. The app sends data only to the Smith server that the user enters (the user's own
computer), and Apple's push service.

Details, for the privacy policy (see "Data the app stores and sends" below).

## Data the app stores and sends

Stored in UserDefaults in the app's sandbox:

- The address of the current Smith server, and the last 8 servers with the date of the last
  connection.
- A random install ID (8 characters), to name the app's viewer sessions on the server.
- The push settings: on or off, the sound, and the last registration (the hub address, the
  APNs device token, and its environment).
- View settings: Show Message Previews, Auto-Scroll to Latest, the History fold of Changes,
  collapsed and hidden projects and machines, the open sections of the Agent tab.

Stored only in this device's Keychain, without sync:

- If the user enables Remote tab sharing, a random token for each Smith hub and Chrome
  extension they pair. Forget This Device deletes the local token.

Sent to the user's own Smith server:

- Everything the user does in the app: prompts, photos attached to a prompt, answers, file
  edits, renames, archive and restore, model choices.
- The install ID, in the names of the viewer sessions.
- For Remote tab sharing, the one-time pairing code, device token and tab selection go
  through the hub to the user's own Chrome extension over HTTPS or loopback.
- For push: the APNs device token, its environment (development or production), the
  device name (for example "Ali's iPhone"), the app's bundle ID, and the chosen sound.

Sent to Apple:

- The app registers for push notifications with Apple's push service (APNs) when the user
  turns them on. The user's Smith hub sends the notifications through APNs.

Not collected: no analytics, no crash reporting service, no ads, no tracking, no accounts, no
location, no contacts. The camera and the photo library are used only when the user attaches
a picture; pictures go only to the user's server.

The demo (Try the Demo) runs in the app's memory and sends nothing.

## Review notes

Smith is a self-hosted tool: a server that runs AI coding agents on the user's own Mac or
Linux computer (npm package `@alivault/smith`, https://smith.aliabbas.net). This app is its
mobile client. It connects only to the user's own server, by its address on the local network
or over Tailscale. There is no account and no sign-in.

**To review the app without a server, tap "Try the Demo" on the first screen.** The demo is a
sample server that runs inside the app, with no network: three projects, a busy agent, an
agent that waits for an answer, Changes with diffs and history, Files with Markdown and an
image, and usage meters. Send a message to see a reply stream; tap an option of the question
to answer it. Settings → Exit Demo goes back to the first screen.

`NSAllowsArbitraryLoads` is on because Smith servers run on the user's own computer, often on
a local network address over plain HTTP (for example `http://192.168.1.20:3141`), where no
TLS certificate is possible. Over Tailscale, the connection is HTTPS.

The app uses only the encryption of the operating system (HTTPS), so
`ITSAppUsesNonExemptEncryption` is NO.

Links:

- Website: https://smith.aliabbas.net
- npm: https://www.npmjs.com/package/@alivault/smith
