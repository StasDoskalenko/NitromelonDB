### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- `Q.like` / `Q.notLike` now match the same records in observers and on LokiJS as SQLite does in fetches. Observers on every adapter (SQLite included) and the LokiJS adapter evaluate `LIKE` in JavaScript, and that matcher disagreed with SQLite, so an observed `Q.like` list could drift from a fresh fetch:
  - Regex metacharacters are now literal. `Q.like('v1.2%')` no longer matches `'v1x2'`, and `+`, `[ab]`, `|`, `?`, `{}` and backslash mean themselves. A pattern with an unbalanced `(` or `[` (`Q.like('50(%')`) used to throw `Invalid regular expression` inside change notification after a write; it now matches.
  - Case folding is ASCII-only, like SQLite's built-in `LIKE`: `Q.like('é%')` no longer matches `'École'` outside SQLite. (Behaviour change for LokiJS users who relied on Unicode case folding.) The query docs now describe these semantics.
  - `_` matches exactly one character, emoji included, as in SQLite.
  - `Q.sanitizeLikeString` now replaces each character with one `_`, emoji included (it used to write `__` for an emoji, one per UTF-16 unit). ``Q.like(`%${Q.sanitizeLikeString('😀 party')}%`)`` now finds `'😀 party'` on every adapter. Before, it found it only in observers and on LokiJS, and never in SQLite fetches.
  - SQLite reads U+FFFE and U+FFFF as U+FFFD, and the JavaScript matcher now does the same.
  - `Q.like` and `Q.notLike` never match `null` (or a missing value). `Q.like('%')` used to match `null` in observers, and LokiJS tested `null` / `undefined` as the strings `'null'` / `'undefined'`.

### Performance

- Observers compile each `Q.like` / `Q.notLike` pattern once, not once per changed record.

### Changes

### Internal

- `fast-check` is a new dev dependency, for a property test that compares the JavaScript `LIKE` matcher with better-sqlite3's `LIKE` on generated patterns and strings.

- iOS test app (`native/iosTest`): moves to the UIScene life cycle. Apps built with the iOS 27 SDK (Xcode 27) fail at launch with "UIScene life cycle is required for apps built with this SDK", so `yarn test:ios` couldn't run there. The window and React Native now start in a new `SceneDelegate` (declared in `Info.plist` with `UIApplicationSceneManifest`), and `AppDelegate` only creates the React Native factory. Scenes are iOS 13+, so older Xcode and iOS versions keep working. Test app only, nothing in the published package changes
