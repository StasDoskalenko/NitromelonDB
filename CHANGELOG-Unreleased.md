### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [Sync] Native Turbo Login (`unsafeTurbo`) now rejects a pulled record with a missing or non-string `id`, as the web adapter already did, with the same error: "expected sync record id to be a string". The whole load rolls back. Before, an id-less record at the start of a `created`/`updated` array was saved with a `NULL` id (a row `find()` can't reach) and the sync succeeded, and an id-less record after one with an id reused that id and failed with a misleading UNIQUE constraint error. Every record now also starts with cleared statement bindings, so nothing carries over from the previous record. If a record repeats the `id` key, the last one wins, as on web. A pulled record that isn't an object (`null`, a string, a number, an array) now also fails with the web adapter's error, "expected sync record to be an object", not simdjson's own type error. Native, so rebuild the app
- [SQLite] Native (iOS/Android/Windows Nitro): an SQLite error while setting up a new database or in `unsafeResetDatabase()` no longer crashes the app (`std::abort()`), which could happen on every launch while the cause lasted (a full disk on first launch, a lock held by another connection). The error now reaches JS, so `onSetUpError` runs, and has an `error.code`: `database_full`, `database_busy`, `database_io`, `database_corrupt`, or `database_error` for anything else. The message keeps the SQLite extended error code. A failed reset also switches SQLite's reset mode back off, so a later `VACUUM` on that connection can't wipe the database, and `database.unsafeResetDatabase()` puts the adapter back when the reset fails, instead of leaving the database unusable for the rest of the process. A native reset can fail after it has emptied the file, so after a failed reset the SQLite adapter fails other calls with that error until `unsafeResetDatabase()` is called again and succeeds. Native, so rebuild the app (#61)
- [SQLite] Native (Nitro): when React Native tears a runtime down and NitromelonDB closes its databases (Android's `NitromelonHost` module on `invalidate()`), the native database object now refuses every later call with a `connection was closed (the React Native runtime was torn down)` error. Before, it closed the SQLite handle but kept using it, a use-after-free. The native code also checks for a closed handle wherever it uses one (including `initialize`, `unsafeExecute` with `sqlString` and the schema check), and setting up or resetting a closed database fails with that same error, not a `database_*` code. Native-only, so rebuild the app
- `Q.like` / `Q.notLike` now match the same records in observers and on LokiJS as SQLite does in fetches. Observers on every adapter (SQLite included) and the LokiJS adapter evaluate `LIKE` in JavaScript, and that matcher disagreed with SQLite, so an observed `Q.like` list could drift from a fresh fetch:
  - Regex metacharacters are now literal. `Q.like('v1.2%')` no longer matches `'v1x2'`, and `+`, `[ab]`, `|`, `?`, `{}` and backslash mean themselves. A pattern with an unbalanced `(` or `[` (`Q.like('50(%')`) used to throw `Invalid regular expression` inside change notification after a write; it now matches.
  - Case folding is ASCII-only, like SQLite's built-in `LIKE`: `Q.like('é%')` no longer matches `'École'` outside SQLite. (Behaviour change for LokiJS users who relied on Unicode case folding.) The query docs now describe these semantics.
  - `_` matches exactly one character, emoji included, as in SQLite.
  - `Q.sanitizeLikeString` now replaces each character with one `_`, emoji included (it used to write `__` for an emoji, one per UTF-16 unit). ``Q.like(`%${Q.sanitizeLikeString('😀 party')}%`)`` now finds `'😀 party'` on every adapter. Before, it found it only in observers and on LokiJS, and never in SQLite fetches.
  - SQLite reads U+FFFE and U+FFFF as U+FFFD, and the JavaScript matcher now does the same.
  - `Q.like` and `Q.notLike` never match `null` (or a missing value). `Q.like('%')` used to match `null` in observers, and LokiJS tested `null` / `undefined` as the strings `'null'` / `'undefined'`.

### Performance

- Observers of simple queries (`query.observe()` on queries that can be matched in memory) no longer slow down quadratically when one change set touches many records, for example a sync pull into a screen that shows a large list. Each change used to look up the record with `indexOf` and remove it with `splice`, a full scan of the current results per changed record; membership now uses a `Set` (built once per observer, on its first change set), and many removals are applied in one pass per change set, while a few are still spliced. One observer processing 50k created records into an empty list: 198 ms → 6 ms on Node (`yarn benchmark:observer`); a single delete is as cheap as before. Result order and emissions are unchanged
- Observers compile each `Q.like` / `Q.notLike` pattern once, not once per changed record.
- A `Q.like` / `Q.notLike` pattern with a run of wildcards (`%%%%x`, `%_%`) no longer stalls observers and LokiJS on long values that don't match. The JavaScript matcher used one wildcard step per `%`, and the regex engine tried every way of splitting the value between them, so `%%%x` against a 5,000-character value took about 15 s on Node, and each extra `%` made it far slower. A run of `%` and `_` is now one step, as in SQLite.

### Changes

### Internal

- `fast-check` is a new dev dependency, for a property test that compares the JavaScript `LIKE` matcher with better-sqlite3's `LIKE` on generated patterns and strings.
- iOS test app (`native/iosTest`): moves to the UIScene life cycle. Apps built with the iOS 27 SDK (Xcode 27) fail at launch with "UIScene life cycle is required for apps built with this SDK", so `yarn test:ios` couldn't run there. The window and React Native now start in a new `SceneDelegate` (declared in `Info.plist` with `UIApplicationSceneManifest`), and `AppDelegate` only creates the React Native factory. Scenes are iOS 13+, so older Xcode and iOS versions keep working. Test app only, nothing in the published package changes
- Removed `native/shared/DatabaseBridge.cpp`, the old-bridge JSI installer. Its body only compiled on Windows, and the Windows project doesn't build it (Windows installs through Nitro), so nothing used it
- Formatting: `src` and `docs-website/src` are formatted with Prettier 3.9.6 again (78 files had drifted since the fork; formatting only, no code changes), and CI now runs the new `yarn prettier:check` in the ESLint job, so unformatted files fail the build. The formatting commit is listed in `.git-blame-ignore-revs` (GitHub's blame skips it; locally run `git config blame.ignoreRevsFile .git-blame-ignore-revs`). `VENDOR.md` is generated by `scripts/vendor-wa-sqlite.mjs`, so Prettier now ignores it. To format your own changes, run `yarn exec prettier --write <files>`
