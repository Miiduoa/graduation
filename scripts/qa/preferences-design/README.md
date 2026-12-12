# Appearance and language preview

This small fixture renders the current mobile `DeviceSettingsScreen` and
`LanguageSettingsScreen` through React Native Web. It imports the actual shared
UI, theme provider and language provider. It gives reproducible component-level
evidence for the Figma N34 preference controls at 390 px and 320 px widths.

## Run

Install the repository's locked dependencies with its documented Node and pnpm
versions. The check also needs Python's `playwright` package and Chromium.

```sh
node scripts/qa/preferences-design/build.mjs
python scripts/qa/preferences-design/check.py
```

The second command uses Playwright's Chromium by default. To use an existing
Chromium binary, set `CHROME_PATH` to its absolute path when running the check.
The Python check starts and stops its own local HTTP server in the same process.
It blocks external requests and every request method other than GET.

Generated `index.html`, `preview.js`, four PNG screenshots and `checks.json` go
under `artifacts/preferences-design/`. Do not commit those generated files.
For manual inspection, serve that directory with a local static HTTP server.

## Verified scope

The browser checks cover no horizontal overflow, 48 px minimum control height,
44 px minimum control width, selected radio semantics, dark appearance, a custom
accent, English labels, saved preferences after reload, and the retained five
language options. The browser runs with reduced motion enabled. The separate
mobile Jest tests cover delayed storage, rapid selections, failed writes, 200%
system font scale, guest navigation, and school/guest deep-link ownership.

## Synthetic boundaries and limits

- React Native is rendered by React Native Web, not an iOS or Android runtime.
- AsyncStorage is represented by browser localStorage; storage failure cases are
  exercised in Jest rather than this browser fixture.
- Native icon rendering and haptics are no-ops; safe-area insets are zero.
- Navigation is a two-screen fixture. It does not include the production tab bar,
  native navigation stack, school login, account data, or network services.

Screenshots show the real preference content in the existing shared screen
shell. They are not a full native-app or pixel-perfect Figma acceptance result.
