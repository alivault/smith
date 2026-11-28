# iOS app (`@smith/ios`)

An Expo (React Native) app for Smith. See README.md for how to run it.

## Expo changes often

Read the major version of `expo` in `package.json` and use the docs of that version (`https://docs.expo.dev/versions/v<major>.0.0/`, or `https://docs.expo.dev/llms.txt`). Do not trust what you remember of older SDKs.

- Add packages with `npx expo install <package>` (it picks versions that match the SDK).
- `ios/` is generated (`npx expo prebuild`, `npx expo run:ios`). Do not edit it; change `app.json` or a config plugin.
- Routes live in `src/app/`. Keep other code in `src/lib` (data, API) and `src/ui` (views).

## Checks

- `pnpm typecheck` (tsc) from `apps/ios`.
- `pnpm export` builds the iOS bundle (`expo export --platform ios`).
- Test against your own Smith with a fake model: `node scripts/fake-smith.mjs --port 3197`. Never use ports 3141, 3142, or 3150, never `~/.smith`, and never a real model.

## Style

- Native iOS first (Apple HIG): system colors (`src/ui/theme.ts`, `PlatformColor`), SF Symbols (`expo-symbols`), native stack headers, toolbars, and search bars (`Stack.Toolbar`, `Stack.SearchBar`).
- Write each decision that changes how the app looks or works in README.md under "Decisions".
