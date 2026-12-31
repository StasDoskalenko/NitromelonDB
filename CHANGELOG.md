# Changelog

All notable changes to this project will be documented in this file.

Contributors: Please add your changes to CHANGELOG-Unreleased.md

## 0.33.0-beta.4 - 2026-12-30

### BREAKING CHANGES

- [SQLite] Node.js: opening, set-up, migrations, `unsafeResetDatabase`, `batch()` / `unsafeExecute()` with `sqls` and `destroyMatching` now reject with the same `error.code` names as on iOS/Android, instead of better-sqlite3's `SQLITE_*` code, so a Node test matches a device. If you checked `error.code === 'SQLITE_FULL'` (or any `SQLITE_*` value) on these calls, read `error.sqliteCode` instead: it keeps better-sqlite3's code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...). A write that breaks a constraint now has no `error.code`, and one in a set-up or migration is `database_error`. Reads keep their `SQLITE_*` code (#314, thanks [@nova28](https://github.com/nova28))

### New features

- [SQLite] iOS/Android/Windows: errors SQLite reports now have its code on `error.sqliteCode` (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...), as on Node.js, so an app can tell a duplicate id from other failed writes without parsing the message. JavaScript only: no need to rebuild the app. See [Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes)

### Fixes

- [SQLite] Errors from opening the database, migrations and writes now have an `error.code`, like set-up and reset errors already did: `database_full`, `database_busy`, `database_io`, `database_corrupt` or `database_error`. Before, a failed migration (passed to `migrationEvents.onError` and `onSetUpError`), a failed `batch()` / `unsafeExecute()` / `destroyMatching` / Turbo Login, or an SQLite error while opening had only a message, so an app couldn't tell a full disk or a lock (try again) from a damaged file (reset) without parsing it. The message still has SQLite's message and extended error code. A write that breaks a constraint (`UNIQUE constraint failed`, ...) isn't a fault of the database, so it keeps only its message, with no code (in a set-up or migration it's `database_error`); so does an error NitromelonDB raises itself while opening or writing (a malformed sync payload, a database with tables but no schema version). Encryption codes and `native_method_missing` are unchanged. Native, so rebuild the app. See [Setup: Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes) (#314, thanks [@nova28](https://github.com/nova28))
- `record.update()` / `record.prepareUpdate()`: if the updater throws (or is an `async` function, which is rejected), the record is now left exactly as it was: field values, `updated_at`, `_status` and `_changed` are restored, and the record can't be changed outside of a writer. Before, the half-made changes stayed on the cached record although nothing was saved: reads of the record returned them, the next successful update wrote them to disk, and the record stayed editable outside of a writer (including from the rest of a rejected `async` updater, which now throws instead). The original error is rethrown unchanged. The changes are not undone if the updater itself prepared or saved the same record (e.g. called `record.markAsDeleted()`) before it threw, since they may already be on their way to disk (#311, thanks [@nova28](https://github.com/nova28))
- [SQLite] Node.js: opening a database whose path is a folder now rejects with `error.code` `database_error`, as on iOS/Android, and SQLite's code on `error.sqliteCode`. It used to reject with Node's own `EISDIR` error

## 0.33.0-beta.3 - 2026-12-23

### Fixes

- [iOS/Android/Windows] Native record ids (`Nitromelon.getRandomIds()`) now come from the operating system's secure random source (`arc4random_buf` on iOS and Android, `BCryptGenRandom` on Windows). Before, each JS thread seeded a Mersenne Twister with a single 32-bit value, so only about 4 billion id sequences were possible, and two app launches (on any devices) that drew the same seed created the same ids in the same order. Across about 77,000 launches a repeat is more likely than not; across 365,000, about 15 are expected. Since a sync backend is told to update a record whose created id already exists, a repeat could make one device's new record overwrite another's. The id format is unchanged (16 characters from `[0-9a-zA-Z]`), with no modulo bias, and generating a batch is faster. The pre-Nitro iOS and Android code (before 0.30) used the OS source too (#315, thanks [@nova28](https://github.com/nova28))

### Internal

- Native unit tests (`yarn test:native-unit`) cover the record id generator: format, no repeats in a million ids, an even spread of characters, and that a failing random source throws (#315, thanks [@nova28](https://github.com/nova28))

## 0.33.0-beta.2 - 2026-12-20

### Fixes

- [Sync] Native Turbo Login (`unsafeTurbo`) now rejects a pulled record with a missing or non-string `id`, as the web adapter already did, with the same error: "expected sync record id to be a string". The whole load rolls back. Before, an id-less record at the start of a `created`/`updated` array was saved with a `NULL` id (a row `find()` can't reach) and the sync succeeded, and an id-less record after one with an id reused that id and failed with a misleading UNIQUE constraint error. Every record now also starts with cleared statement bindings, so nothing carries over from the previous record. If a record repeats the `id` key, the last one wins, as on web. A pulled record that isn't an object (`null`, a string, a number, an array) now also fails with the web adapter's error, "expected sync record to be an object", not simdjson's own type error. Native, so rebuild the app (#305, thanks [@nova28](https://github.com/nova28); follow-up in #307)
- [SQLite] Native (iOS/Android/Windows Nitro): an SQLite error while setting up a new database or in `unsafeResetDatabase()` no longer crashes the app (`std::abort()`), which could happen on every launch while the cause lasted (a full disk on first launch, a lock held by another connection). The error now reaches JS, so `onSetUpError` runs, and has an `error.code`: `database_full`, `database_busy`, `database_io`, `database_corrupt`, or `database_error` for anything else. The message keeps the SQLite extended error code. A failed reset also switches SQLite's reset mode back off, so a later `VACUUM` on that connection can't wipe the database, and `database.unsafeResetDatabase()` puts the adapter back when the reset fails, instead of leaving the database unusable for the rest of the process. A native reset can fail after it has emptied the file, so after a failed reset the SQLite adapter fails other calls with that error until `unsafeResetDatabase()` is called again and succeeds. Native, so rebuild the app (#61, #297, thanks [@nova28](https://github.com/nova28))
- [SQLite] Native (Nitro): when React Native tears a runtime down and NitromelonDB closes its databases (Android's `NitromelonHost` module on `invalidate()`), the native database object now refuses every later call with a `connection was closed (the React Native runtime was torn down)` error. Before, it closed the SQLite handle but kept using it, a use-after-free. The native code also checks for a closed handle wherever it uses one (including `initialize`, `unsafeExecute` with `sqlString` and the schema check), and setting up or resetting a closed database fails with that same error, not a `database_*` code. Native-only, so rebuild the app (#299, thanks [@nova28](https://github.com/nova28))
- `Q.like` / `Q.notLike` now match the same records in observers and on LokiJS as SQLite does in fetches. Observers on every adapter (SQLite included) and the LokiJS adapter evaluate `LIKE` in JavaScript, and that matcher disagreed with SQLite, so an observed `Q.like` list could drift from a fresh fetch (#304, thanks [@nova28](https://github.com/nova28)):
  - Regex metacharacters are now literal. `Q.like('v1.2%')` no longer matches `'v1x2'`, and `+`, `[ab]`, `|`, `?`, `{}` and backslash mean themselves. A pattern with an unbalanced `(` or `[` (`Q.like('50(%')`) used to throw `Invalid regular expression` inside change notification after a write; it now matches.
  - Case folding is ASCII-only, like SQLite's built-in `LIKE`: `Q.like('é%')` no longer matches `'École'` outside SQLite. (Behaviour change for LokiJS users who relied on Unicode case folding.) The query docs now describe these semantics.
  - `_` matches exactly one character, emoji included, as in SQLite.
  - `Q.sanitizeLikeString` now replaces each character with one `_`, emoji included (it used to write `__` for an emoji, one per UTF-16 unit). ``Q.like(`%${Q.sanitizeLikeString('😀 party')}%`)`` now finds `'😀 party'` on every adapter. Before, it found it only in observers and on LokiJS, and never in SQLite fetches.
  - SQLite reads U+FFFE and U+FFFF as U+FFFD, and the JavaScript matcher now does the same.
  - `Q.like` and `Q.notLike` never match `null` (or a missing value). `Q.like('%')` used to match `null` in observers, and LokiJS tested `null` / `undefined` as the strings `'null'` / `'undefined'`.

### Performance

- Observers of simple queries (`query.observe()` on queries that can be matched in memory) no longer slow down quadratically when one change set touches many records, for example a sync pull into a screen that shows a large list. Each change used to look up the record with `indexOf` and remove it with `splice`, a full scan of the current results per changed record; membership now uses a `Set` (built once per observer, on its first change set), and many removals are applied in one pass per change set, while a few are still spliced. One observer processing 50k created records into an empty list: 198 ms → 6 ms on Node (`yarn benchmark:observer`); a single delete is as cheap as before. Result order and emissions are unchanged (#303, thanks [@nova28](https://github.com/nova28))
- Observers compile each `Q.like` / `Q.notLike` pattern once, not once per changed record (#304, thanks [@nova28](https://github.com/nova28)).
- A `Q.like` / `Q.notLike` pattern with a run of wildcards (`%%%%x`, `%_%`) no longer stalls observers and LokiJS on long values that don't match. The JavaScript matcher used one wildcard step per `%`, and the regex engine tried every way of splitting the value between them, so `%%%x` against a 5,000-character value took about 15 s on Node, and each extra `%` made it far slower. A run of `%` and `_` is now one step, as in SQLite (#307).

### Internal

- `fast-check` is a new dev dependency, for a property test that compares the JavaScript `LIKE` matcher with better-sqlite3's `LIKE` on generated patterns and strings (#304, thanks [@nova28](https://github.com/nova28)).
- iOS test app (`native/iosTest`): moves to the UIScene life cycle. Apps built with the iOS 27 SDK (Xcode 27) fail at launch with "UIScene life cycle is required for apps built with this SDK", so `yarn test:ios` couldn't run there. The window and React Native now start in a new `SceneDelegate` (declared in `Info.plist` with `UIApplicationSceneManifest`), and `AppDelegate` only creates the React Native factory. Scenes are iOS 13+, so older Xcode and iOS versions keep working. Test app only, nothing in the published package changes (#294, thanks [@nova28](https://github.com/nova28))
- Removed `native/shared/DatabaseBridge.cpp`, the old-bridge JSI installer. Its body only compiled on Windows, and the Windows project doesn't build it (Windows installs through Nitro), so nothing used it (#297, thanks [@nova28](https://github.com/nova28))
- Formatting: `src` and `docs-website/src` are formatted with Prettier 3.9.6 again (78 files had drifted since the fork; formatting only, no code changes), and CI now runs the new `yarn prettier:check` in the ESLint job, so unformatted files fail the build. The formatting commit is listed in `.git-blame-ignore-revs` (GitHub's blame skips it; locally run `git config blame.ignoreRevsFile .git-blame-ignore-revs`). `VENDOR.md` is generated by `scripts/vendor-wa-sqlite.mjs`, so Prettier now ignores it. To format your own changes, run `yarn exec prettier --write <files>` (#293, thanks [@nova28](https://github.com/nova28))

## 0.33.0-beta.1 - 2026-12-07

### Fixes

- [SQLite] Native (Nitro): a native method missing from the installed app (the JS bundle is newer than the native build, e.g. after an over-the-air JS update) now fails with "the native build has no method X ... Rebuild and reinstall the native app" and `error.code = 'native_method_missing'`. It used to say "database failed to open", which an app could answer by resetting a perfectly good database (follow-up to #287) (#295, thanks [@nova28](https://github.com/nova28))
- [SQLite] A bad `encryption.passphrase` (not a string, e.g. a number or object returned by a passphrase function) is reported by type only. The error message no longer contains the value (#295, thanks [@nova28](https://github.com/nova28))

### Changes

- Native: the vendored simdjson moves from 5.1.1 to 5.3.0 (#247). Rebuild the native app

### Internal

- CI: the `ci-check` job compiles `native/shared` and `native/nitro` as C++20 with `-Wall -Wextra -Werror` under both `g++` and `clang++` (`yarn check:native-syntax`), so GCC-only warnings such as the C++20 deprecation of `std::atomic_load(&shared_ptr)` (#290) fail in minutes on ubuntu instead of in the Windows job. It surfaced and fixed three warnings (a `-Wsign-compare` in `Database-sqlite.cpp`, a `-Wreorder` in the `Database` constructor, an unused `rt` in `runBlock`). `scripts/test-native-unit` now builds as C++20 too (#296, thanks [@nova28](https://github.com/nova28))

## 0.33.0-beta.0 - 2026-12-06

### Fixes

- [SQLite] `adapter.unsafeCloseConnection()` now closes the connection on React Native (the Nitro dispatcher). It used to fail with "Cannot run database method unsafeCloseConnection because database failed to open" (the native method is `unsafeClose`) and left the connection open, so encrypting the same database in place from another adapter later failed with `rekey_failed` ("Couldn't leave WAL mode"). As on Node, calls on a closed adapter fail and closing it again does nothing (#287, thanks [@nova28](https://github.com/nova28) for your first contribution!)
- [SQLite] Native (iOS/Android/Windows Nitro): after `unsafeCloseConnection()`, the native database object refuses every call with a `connection was closed` error instead of keeping a pointer to the closed SQLite handle, and the memory-warning handler (which runs on another thread and doesn't go through JS) no longer calls `releaseMemory()` on a closed database. Closing a database that was never opened clears its passphrase. Native-only, so rebuild the app (#290, thanks [@nova28](https://github.com/nova28)!)

### Internal

- Build: the library's Babel config uses `@babel/plugin-transform-*` in place of seven deprecated `@babel/plugin-proposal-*` plugins (class-properties, json-strings, nullish-coalescing-operator, object-rest-spread, optional-chaining, private-methods, unicode-property-regex), with the same options. Babel's newer transforms emit slightly tighter optional chaining in `dist/` (fewer temporaries, `a == null || a.f()` for calls whose value is unused), same behavior. The root lockfile moves Metro from 0.87.0 to 0.87.3, which no longer depends on `image-size` (CVE-2025-71329 / GHSA-5p2g-fcmc-qvqq). Dev-only: none of these are runtime dependencies of the published package
- Build: the root `Gemfile` (CocoaPods for the iOS test app and CI) moves Active Support from 7.2.3.2 to 8.0.5.2, the patched release for GHSA-8474-xrp6-wh69 / CVE-2026-126080 (a DoS in `safe_constantize`, which CocoaPods doesn't call with untrusted input). `cocoapods-core` 1.17.0 still caps Active Support below 8, so the Gemfile lifts that cap with Bundler 4.1's `override` until a CocoaPods release includes CocoaPods/Core#790. The lockfile is now bundled with Bundler 4.1.1 (older Bundlers switch to it on `bundle install`), and the Gemfile asks for Ruby 3.2+, which Bundler 4 already needed. `pod install` produces the same Pods tree as before
- Build: the root, `docs-website`, sync-server, and example lockfiles move off the open Dependabot advisories for build tooling. `tar` goes from 7.5.x to 8.1.0: it only comes in through the node-gyp that Yarn adds to build better-sqlite3, and node-gyp 13.1.0 still asks for tar 7, so `.yarn/patches/node-gyp-npm-13.1.0-tar8.patch` applies upstream nodejs/node-gyp#3396 (two lines, tar 8 has no Node streams) until a node-gyp release includes it; the Node headers it installs are identical to tar 7's. Also `websocket-driver` 0.7.5 → 0.8.3 (docs dev server, via SockJS), `ws` → 7.5.14 / 8.23.1, `minimatch` → 11.0.10, `glob` → 14.0.7, `node-forge` → 1.4.4, and `cross-spawn` 6.0.6 → 6.0.10 (NotesApp_windows). Dev-only: none of these are runtime dependencies of the published package

## 0.33.0-alpha.0 - 2026-11-28

### Highlights

- **Database encryption, opt-in** (#60): the database file can be encrypted in SQLCipher 4's format (AES-256) on iOS, Android, Windows, Node and Electron. Turn on one switch in your app's `package.json`, rebuild, and give `SQLiteAdapter` a passphrase (it can come from the Keychain or Keystore asynchronously). Existing users' plain databases can be encrypted in place, with progress events and a `useEncryption()` hook, and an interrupted encryption never damages the file. Databases from other SQLCipher 4 libraries open with their passphrase. Apps that don't turn it on ship no cryptography from NitromelonDB, so their export-compliance answer stays the same. See [Encryption](https://stasdoskalenko.github.io/NitromelonDB/docs/Encryption/Intro). The web (LokiJS, wa-sqlite) doesn't support it yet.

### New features

- **Database encryption** (opt-in, iOS, Android, Windows, Node and Electron, #60), in the SQLCipher 4 format (AES-256, HMAC-SHA512, PBKDF2):
  - **The encryption build.** Add `"nitromelondb": { "encryption": true }` to your app's `package.json` (or set `NITROMELONDB_ENCRYPTION=1`) and rebuild the native app: iOS, Android and Windows then compile [SQLite3 Multiple Ciphers](https://github.com/utelle/SQLite3MultipleCiphers) 2.7.1. Without the switch nothing changes, and apps contain no cryptography from NitromelonDB. That is why it is opt-in: Apple's export-compliance answer covers every library an app links. In the encryption build, iOS uses the bundled SQLite instead of the system one, with Apple's behavior-affecting options (WAL `synchronous=NORMAL`, FTS3/4/5, R*Tree, math functions, 500,000 bound variables), and SQLite's symbols are hidden, so it doesn't clash with expo-sqlite, op-sqlite, SQLCipher or the system SQLite. Size per arm64 slice: about +1.2 MB on iOS, +110 KB on Android. Passing `encryption` to the Expo config plugin fails with a pointer to `package.json`.
  - **The passphrase.** `new SQLiteAdapter({ encryption: { passphrase } })` opens or creates an encrypted database. The passphrase can be a function (Keychain, biometric prompt, server): every database call waits for it. An empty passphrase, a wrong or missing one, or a plain database where an encrypted one was expected fails setup with `error.code` (`encryption_key_invalid`, `encryption_key_required`, `database_not_encrypted`) and never changes or resets the file. A passphrase given to a build without the switch throws `encryption_unavailable` naming the fix, instead of writing a plaintext database. LokiJS and the web refuse the option.
  - **Existing users.** With `ifUnencrypted: 'open'`, a plain database from an earlier app version opens as it is, and `database.unsafe_EncryptDB(passphrase)` (in a writer) encrypts it in place, keeping every record. The same call changes the passphrase of an encrypted database, and `database.unsafe_DecryptDB()` decrypts (by writing a decrypted copy and replacing the file with it, so it needs free space for the copy). Reads made meanwhile wait, the JS thread doesn't block, and `encryption.events` (`onStart` with the size, `onSuccess`, `onError`) report it. Killing the app in the middle leaves the database either as it was or fully re-keyed, never damaged: the next launch rolls back an interrupted encryption before opening the file. Also `database.isDBEncrypted()`, `SQLiteAdapter.isEncryptionAvailable()` and `SQLiteAdapter.getDatabaseEncryptionState(dbName)` (reads the file header only).
  - **Node and Electron.** Install `better-sqlite3-multiple-ciphers` (better-sqlite3 with the same SQLite3 Multiple Ciphers and SQLite versions) and NitromelonDB uses it instead of `better-sqlite3`: the same `encryption` option, errors and file format, so a database moves between Node and the apps. Without it, a passphrase throws `encryption_unavailable`, and nothing else changes. With it, a file that isn't plain SQLite, opened without a passphrase, fails with `encryption_key_required` instead of being treated as damaged; a re-key refuses while another adapter in the process has the file open
  - **Interoperable with SQLCipher.** Files are in SQLCipher 4's own layout, so the `sqlcipher` shell and DB Browser for SQLite open them, and databases that other SQLCipher libraries encrypted with SQLCipher 4's defaults (Room/SQLCipher, expo-sqlite `useSQLCipher`, op-sqlite `sqlcipher`) open with their passphrase. Tested with a database written by SQLCipher 4 itself. Like SQLCipher, encrypted connections zero deleted content (`secure_delete`)
  - **Progress.** `encryption.events.onProgress({ operation, progress })` reports how far `unsafe_EncryptDB()` and `unsafe_DecryptDB()` have come, from 0 to 1, about every 200 ms (iOS, Android, Windows). SQLite reports no progress for a re-key, so native code estimates it from what has been written (the decrypted copy, the rollback journal, and while encrypting the temporary encrypted copy first): it only moves forward. Listeners on `encryption.events` that throw are logged and no longer stop the operation's callback. `adapter.subscribeToEncryptionEvents(events)` adds more listeners.
  - **`useEncryption()` hook** (`nitromelondb/react`, `nitromelondb/hooks`): `{ state, operation, progress, error, encrypt, decrypt }`. `state` is `'loading'`, `'encrypted'`, `'unencrypted'` or `'unavailable'`; it follows every encrypt and decrypt, not only its own.
  - **iOS App Groups.** `encryption: { plaintextHeader: true }` keeps the first 32 bytes of the file (SQLite's header) plain, as SQLCipher's `cipher_plaintext_header_size` does, so that iOS doesn't kill an app that is suspended with the database open in a shared container. The key's salt moves to `<database>-nitromelon-salt` next to it (written before the database depends on it, deleted when it no longer does); without it, opening fails with the new `encryption_salt_missing` and leaves the file alone. An encrypted database in the other layout is re-keyed into the one asked for when it's opened (with `encryption.events`), and back when the option is turned off. Killed at any point, every change of layout opens in the old or the new one. Not on Node and Electron, which refuse the option and such a file with `encryption_unavailable`.
  - **Coming from SQLCipher.** A database another SQLCipher library encrypted with SQLCipher 4's default settings opens with its passphrase, and one opened with a raw key (`x'` and 64 hex digits, or 96 with the salt, as SQLCipher takes it) with the same string; both tested against a database SQLCipher wrote. A new docs page, *Coming from SQLCipher*, says which databases open as they are (including those from the WatermelonDB SQLCipher patch) and how to convert the others (SQLCipher 3, changed settings) with SQLCipher's own `cipher_migrate` and `sqlcipher_export` before moving to NitromelonDB.
  - **Agent skill `nitromelondb-encryption`**: adds encryption to an app step by step (build switch, passphrase in the Keychain / Keystore, existing users with progress, setup errors without resets, logout, App Groups) and checks the file on disk. `nitromelondb-audit` checks encryption setups (S11), and `nitromelondb-migrate-from-watermelondb` handles apps that patched WatermelonDB for SQLCipher.
  - New docs section, Encryption (its own sidebar category): why it's opt-in, setup per platform, keeping the passphrase in the Keychain/Keystore, migrating existing users, changing the passphrase and logging out, more than one connection, error codes, how it works, and Apple's export-compliance table

### Fixes

- `SQLiteAdapter.getDatabaseEncryptionState()` on the web rejects with `error.code` `encryption_unavailable`, like the web's other encryption calls, instead of an error without a code
- Native: errors from opening a database (e.g. a full disk) were thrown as pointers, which nothing could catch as an error; and `SqliteDb` and `Database` left their "already closed" flags uninitialized

### Internal

- Encryption upgrade test (`scripts/ci-notesapp-encryption-upgrade.sh`), new steps: Windows now runs step 9 too (a Turbo Login sync into the encrypted database: the script starts the sync server and exempts the app from loopback isolation); on iOS, NotesApp opened with a `nitromelonPlaintextHeader` launch argument moves its database to the `plaintextHeader` layout and back, checked on disk (SQLite's header, encrypted from byte 32, the salt file, and no salt file afterwards); and on every platform, about 135 MB of filler notes (a new NotesApp button), then decrypting and encrypting must each report progress that only moves forward (`encryption-progress`)
- `yarn benchmark:encryption` (`native/benchmarks/EncryptionBenchmark.cpp`): the same workload on the default build, the encryption build without a key and with one, plus encrypt / re-key / decrypt times. Results in docs/Encryption/HowItWorks ("What it costs").
- Native SQLite is compiled through `native/shared/NitromelonSqlite.c` on every platform, with all options in `NitromelonSqliteConfig.h`, and native code includes `NitromelonSqlite.h` instead of `<sqlite3.h>`. `native/vendor/sqlite3mc` holds the sqlite3mc amalgamation (`scripts/vendor-sqlite3mc.mjs`, checked against the release's `SHA256SUMS`). The weekly bump workflow moves both vendored copies together, so the default and encryption builds are always on the same SQLite. `yarn test:native-unit` builds and tests both, checks they share a SQLite version, that the default build has no encryption, and that the encryption build encrypts (SQLCipher 4 defaults, wrong key fails, in-place encrypt, re-key and decrypt) and exports only `nitromelon_`-prefixed symbols
- Releases: release lines. **Cut Release Line** creates `release/X.Y.x` from a published tag, and Prepare Release and Publish Release run on it as on master, so `X.Y.*` versions (an alpha promoted as it was tested, hotfixes) ship without master's newer work. After a line's release, Publish Release opens a PR recording it in master's `CHANGELOG.md`. npm channel tags only move forward (an older line's release gets `latest-X.Y`), Prepare Release on master refuses versions that belong to a line, and CI runs on pushes to lines (`.github/workflows/README.md`, Release lines)
- Encryption: the native open and re-key logic is in `native/shared/SqliteEncryption.cpp`, tested by `yarn test:native-unit` in both builds, including killing a process in the middle of encrypting, re-keying and decrypting. New CI jobs build NotesApp for iOS and Android with the encryption build next to the plain one, then, on a simulator and an emulator, install the plain build, upgrade it to the encryption build, encrypt the database, and check the file in the app's data folder between steps (`scripts/ci-notesapp-encryption-upgrade.sh`, flows in `examples/NotesApp/maestro-encryption`). NotesApp shows the encryption state and an Encrypt button in the encryption build, and a setup error screen instead of loading forever. The Nitro adapter's `setStoreWholeNumbersAsIntegers` no longer opens the database, so opening errors come from `initialize`
- Agent instructions: one `CLAUDE.md` per folder (each `AGENTS.md` is a symlink to it, for Codex and Cursor), replacing the duplicated `.claude/rules` and the per-prompt Claude Code hook. New guides for `examples/NotesApp_windows`, `native/windows`, `.github/workflows` and `examples/benchmark`.

## 0.32.1 - 2026-11-22

### New features

- **Agent skills** for AI coding agents (Claude Code, Cursor, Codex and others), in `skills/`. Install with `npx skills add StasDoskalenko/NitromelonDB`. `nitromelondb-install` adds NitromelonDB to a new app: packages, decorators and TypeScript setup for the platform (Expo, Expo web, bare React Native, Vite, Webpack, Node, Electron, Windows), Expo plugin, schema, migrations, models, the `Database`, `DatabaseProvider`, and a data layer on observing hooks and batched writers. `nitromelondb-schema` designs the schema from the app's types, API and stored state, and makes every later change with its migration. `nitromelondb-sync` builds both sides of sync: the backend's pull and push endpoints (from the reference server's rules) and the app's sync engine (one sync at a time, retry, triggers, logout), with two-device tests. `nitromelondb-migrate-from-watermelondb` does the WatermelonDB migration (packages, imports, mocks, patches, old native linking and config plugins, adapter, Babel), then proposes what NitromelonDB adds. `nitromelondb-migrate-decorators` moves models to standard decorators. `nitromelondb-audit` reviews an app's setup and reports problems with `file:line`. `nitromelondb-indexes` finds missing and unused indexes and writes the migration. The docs now lead with the agent route: Installation, the README, Setup, Schema and Sync point to the skills first, then the manual steps. See the new Agent skills page, and the new Building a fast app section of Performance. The coding-agent prompt for standard decorators moved from the migration guide to the Decorators page
- **Paginated pulls** (#50), opt-in on both sides. Pass `paginatedPulls: true` to `synchronize()`, and have the server page only for apps that ask (`paginated=true` in the docs and examples). A page comes with a `nextCursor`, and `synchronize()` calls `pullChanges()` again with `cursor` until a page comes without one. Each page is applied in its own write (one page in memory at a time), `lastPulledAt` only moves after the last page, local changes are pushed once at the end, and a sync that stops halfway continues from the saved cursor next time (or starts over after an app update changed the schema). Without `paginatedPulls`, `nextCursor` is ignored as before, and development builds warn. They also warn about `experimentalHasMore` (from an unreleased WatermelonDB pull request), which isn't supported. The Sync docs and examples use paginated pulls by default: the example sync server pages for apps that ask (`SYNC_SERVER_PAGE_SIZE`, 1000 by default; keyset pages by `(last_modified, id)` over a fixed snapshot timestamp), and NotesApp asks

### Changes

- Docs (Installation): the Babel decorator plugins are installed as `@^7`, since npm's `latest` is Babel 8 and React Native's preset is on 7 (npm failed with `ERESOLVE`). New notes for Vite 8, which has no Babel step: decorators come from `tsconfig`, apps with `"type": "module"` need `legacy.inconsistentCjsInterop` for default imports from `nitromelondb`, and standard decorators go through `@rolldown/plugin-babel`. Web apps without Expo are pointed at the LokiJS adapter
- Sync: `log.newLastPulledAt` is now set once the pulled changes are applied, not before

### Internal

- CI: Yarn waits 3 minutes per download (was 1) and retries 5 times (was 3), and the jobs that install the sync server cache Yarn's downloads. A timed-out download from npm crashed Yarn and failed the NotesApp iOS (Maestro) job on master
- NotesApp web: a Playwright test where two devices on wa-sqlite (two browser profiles) sync through the reference sync server: first syncs in both directions, a note reaching the other device, both syncing at once (a rejected push resolved by syncing again), and synced data surviving a reload. The sync server gets an optional `SYNC_SERVER_CORS_ORIGIN` so web apps can call it (`yarn start:notes-app` allows any origin)
- CI: the iOS Maestro job recovers when Maestro's XCTest driver dies mid-run (an XCTest screenshot timeout under load ends the driver, and every remaining flow fails; mobile-dev-inc/maestro#3538, not fixed in Maestro 2.12.1). If the driver's logs show it died, the flows that didn't pass run once more with a freshly installed driver, with a warning on the job. A run where the driver stayed up is never retried. Each attempt keeps its own diagnostics folder
- Sync end-to-end tests for paginated pulls on SQLite and LokiJS: first and incremental syncs in pages, server changes and local edits between pages, an interrupted pull continuing from its cursor, an app update in the middle of one, a push conflict with a change made during the pull, and batched pulls. The random convergence test also runs against a server sending pages of 7, with pulls interrupted halfway
- Sync end-to-end tests for a custom `conflictResolver` with an app-side retry loop (called for every pulled update, resolving on the retry after a rejected push, giving up and pushing later, never asked about deletions) and for migration syncs turned on after an app shipped (`migrationsEnabledAtVersion` later than the version a device logged in on, and the fallback when a device has no noted version). The Sync docs now spell out what a `conflictResolver` is called with and when it must mark a column as changed
- CI: the Android flashlight benchmark adjusts CPU, FPS and score for the CI machine's speed, like the iOS benchmark does with WatermelonDB: a fixed NotesApp build (v0.32.0, built once and cached) runs in turns with each commit's, and how it compares with its usual values is that job's machine factor. The PR comment compares the adjusted values with the median and range of master's last 10 runs (🟢 better, 🟡 within range, 🔴 clearly worse, ⬆️ / ⬇️ for the direction), and the performance page charts them (once enough runs have the reference)
- CI: the iOS sync benchmark compares NitromelonDB with WatermelonDB run by run. Each metric's speedup is the median of the speedups of the runs side by side, which varies 2.5% from job to job for the stress test (8.1% for best runs, which the comment and charts compared before). On the performance page, each metric is adjusted for the CI machine by WatermelonDB's result on the same workload instead of a mix of four workloads, and points are median runs. The chart showed a 19% stress-score drop at #218 that wasn't there: #220 began recording best runs in the same job, and the machine factor's history median mixed them with older medians. With this change, the stress score's job-to-job variation goes from 15% to 7%, Sync 50k from 10% to 4%
- CI: the iOS sync benchmark measures the runner's own speed during every run with a small sampler (a fixed CPU+memory workload every 100 ms and a 4 KiB write + fsync every second), and records how well it tracks the runs, to find out whether a hardware baseline adjusts for the machine better than WatermelonDB does. Probing the hardware between rounds with open-source tools (7-Zip, sysbench, fio, a Metal kernel) showed the runner's speed swings 4.5x and changes within a minute, so only a measure taken during a run can describe it. Nothing adjusts by the sampler yet. Rows record when each run started and ended
- NotesApp Windows example: React Native Windows 0.85.0 → 0.85.2 (dependency bumps and a RichEdit load-path hardening; no API changes). Its default Hermes build is unchanged, so the `HermesVersion` pin in `ExperimentalFeatures.props` stays. The Windows e2e suites pass on it.
- Example apps (NotesApp, NotesApp_windows, benchmark) and the iOS test project now use `react-native-nitro-modules` and `nitrogen` 0.37.2. The generated Nitro code only changes in its header comments. On Windows, `NitromelonDB.vcxproj` builds against both Nitro source layouts, so apps on Nitro 0.35–0.36 keep working while apps on 0.37 build too.
- NotesApp Windows example: pinned Hermes is now `0.0.0-2610.28001-08ee40a5` (was `0.0.0-2605.6002-2279da22`), the first published build with the fix for the `HadesGC::OldGen::search` crash that RNW 0.85's default Hermes has ([hermes-windows#392](https://github.com/microsoft/hermes-windows/issues/392), fixed in [#395](https://github.com/microsoft/hermes-windows/pull/395)). The Windows e2e suites pass on it. The pin can go once RNW's own default is that build or newer.

## 0.32.0 - 2026-11-13

### Highlights

- Faster sync than 0.31.1: pushing local changes is 2.6–3.2× faster (marking them as synced now takes linear time), and a 50,000-record sync is 1.1× faster overall, its update pull 1.17×. Measured head to head on the iOS simulator with Release builds, the rest is within a few percent of 0.31.1: the Realistic and Incremental sync benchmarks and the stress test are unchanged, and a few sync phases are up to 5% slower ([raw data](https://github.com/StasDoskalenko/NitromelonDB/tree/master/examples/benchmark/results/2026-11-08-ios-v0.32-vs-v0.31.1)). Against WatermelonDB 0.28 with JSI, NitromelonDB is now faster in every benchmark we run: 2.0× for an initial sync of a fresh install, 1.4× for many small syncs, 1.5× for a 50,000-record sync and 1.4× for bulk writes and deletes, with the stress test's query phase level.
- Every decorator also works with standard (TC39 2023-11) decorators and the `accessor` keyword. Legacy decorators stay the default for now, and on Expo they need no Babel setup at all. See [Decorators](https://stasdoskalenko.github.io/NitromelonDB/docs/Advanced/StandardDecorators).

### BREAKING CHANGES

- SQLite adapter (all platforms): a database file that has tables but schema version 0 (`PRAGMA user_version`) now fails to initialize instead of being silently wiped. Version 0 normally means a new, empty database, so such a file wasn't set up by NitromelonDB, or its header is damaged, and setting it up from scratch deleted every table in it without an error. The adapter now reports it through `onSetUpError` ("... has tables but no schema version ...") and leaves the file alone. `database.unsafeResetDatabase()` is the explicit way to start over. Files with only SQLite's own tables, or Android's `android_metadata`, are still set up as new. Databases with a newer version than the app's schema are still reset, as before.
  - When this happens: the database path holds a file NitromelonDB didn't create. For example, an Electron app that stored data with plain `better-sqlite3` in `userData/app.db` (never setting `PRAGMA user_version`) and switches to NitromelonDB with the same `dbName`. Before, the first launch of the new version deleted every user's data without an error; now setup fails, so the problem shows up in development. Also: a prepopulated database built with the `sqlite3` CLI or DB Browser without setting `user_version`, a file Android's `SQLiteDatabase` created directly, or a damaged file header (rare).
  - It never happens for databases NitromelonDB or WatermelonDB created: they always set the version together with the tables.
- Sync: pulled records with a non-string `id` (for example a number) are now rejected, and the pull fails. Before, they were given a random id, so they were already broken, just silently. If your server sends numeric ids, convert them to strings ([#194](https://github.com/StasDoskalenko/NitromelonDB/pull/194) by @joker-777).

### New features

- Standard decorators ([#182](https://github.com/StasDoskalenko/NitromelonDB/issues/182)): every decorator now also works with standard (TC39 2023-11) decorators, which TypeScript 5+ uses when `experimentalDecorators` is off and Babel compiles with `version: '2023-11'`. Legacy decorators stay the default for now (on Expo, `babel-preset-expo` enables them with no Babel setup), and the docs use them. With standard decorators, declare model fields with `accessor` (`@text('title') accessor title`). Models without it keep working under standard decorators, so you can migrate one at a time: plain fields get their getter and setter on each record when it's created, which is slower (about 2 µs per record with five fields in a Node benchmark), and development builds warn once per field. `@lazy` also accepts a getter (`@lazy get comments() { ... }`) in both modes, which stays lazy with standard decorators; on a field, standard decorators compute the value when the record is created. `@experimentalFailsafe` still needs legacy decorators. The decorator types type-check with `experimentalDecorators` on and off. Checked end to end on Hermes: the NotesApp Maestro flows pass with standard decorators, with both `accessor` and plain fields. See [Decorators](https://stasdoskalenko.github.io/NitromelonDB/docs/Advanced/StandardDecorators). The [migration guide](https://stasdoskalenko.github.io/NitromelonDB/docs/Migrating#optional-standard-decorators) has the steps, and a prompt you can copy into a coding agent to do the switch.
- Development builds now report decorators that compiled but don't work. The first record of each model class is checked, and if a decorated field is also a plain property on the record (which hides the decorator, so reads return `undefined` and writes never reach the database, with no other error), NitromelonDB logs an error naming the fields and the fix. The usual causes: TypeScript or esbuild compiling models with `useDefineForClassFields` on (the default for ES2022+ targets; set it to `false`), or a Babel setup that compiles class fields before the decorators run. Production builds skip the check.
- New `destroyTable({ table })` migration step. On SQLite (native, Node and web), it's `DROP TABLE IF EXISTS`. On LokiJS, the collection is removed and its data is deleted from IndexedDB, so it's no longer loaded and parsed on every launch (also if it was already removed from Loki). Migration syncs skip tables and columns destroyed later in the migrated range ([#193](https://github.com/StasDoskalenko/NitromelonDB/pull/193), [#201](https://github.com/StasDoskalenko/NitromelonDB/pull/201) by @joker-777).
- `new SQLiteAdapter({ storeWholeNumbersAsIntegers: true })` stores whole numbers as SQLite `INTEGER` instead of `REAL` (iOS, Android, Windows and Node; web ignores it). Queries that scan or sort a table get faster (10% for the stress test's queries in the benchmark app, now ahead of WatermelonDB there); sync and writes stay within 1 to 2%. Off by default, because raw SQL (`Q.unsafeSqlQuery`, `Q.unsafeSqlExpr`, `unsafeExecute`) can see the difference: `/` between two whole numbers is integer division, turning one into text gives `'42'` instead of `'42.0'` (this also affects `Q.like` and `Q.includes` on number columns), and `typeof()` returns `integer`. Queries built with `Q`, models and sync behave the same.
  - Data already on the device is converted once, in the background, after the database opens: no launch delay and nothing to wait for (opening the database, seeding, sync and queries run alongside it), values don't change, records aren't marked as changed, and it continues on the next launch if interrupted.
  - Turning the option off again converts the numbers back to `REAL` the same way, so rolling back a release that turned it on restores exactly the previous behavior.
  - Development builds warn about raw SQL that might be affected.
  - The [Performance](https://stasdoskalenko.github.io/NitromelonDB/docs/Advanced/Performance) guide walks through checking an app (including a prompt for AI coding agents), turning it on, and rolling back.

### Fixes

- Android: builds with AGP 9's built-in Kotlin (`android.builtInKotlin=true`) no longer fail with `package com.margelo.nitro.watermelondb does not exist`. The nitrogen-generated Kotlin sources are now also in `kotlin.srcDirs`, which built-in Kotlin compiles, not only in `java.srcDirs` ([#191](https://github.com/StasDoskalenko/NitromelonDB/issues/191), [#207](https://github.com/StasDoskalenko/NitromelonDB/pull/207) by @joker-777).
- Sync: a pulled changeset is now validated in full before any of it is applied: table and record shape, string ids, and no id listed more than once in a table's `created` / `updated` / `deleted`. Before, an invalid record found halfway through left the records prepared before it broken in memory, and updating them failed until the app restarted ([#194](https://github.com/StasDoskalenko/NitromelonDB/pull/194) by @joker-777).
- Sync: when a pull brings a record with the same id as a locally created, not yet pushed one, the conflict is now resolved per column, as for locally updated records: locally set columns win, the rest comes from the server. Before, the remote version won entirely and the local values were lost ([Nozbe/WatermelonDB#1533](https://github.com/Nozbe/WatermelonDB/issues/1533), [#186](https://github.com/StasDoskalenko/NitromelonDB/issues/186), [#195](https://github.com/StasDoskalenko/NitromelonDB/pull/195) by @joker-777). The locally set columns are inferred when the conflict happens: every column whose value isn't the column's default (null, or `''` / `0` / `false` if it isn't optional), plus the columns changed by updates since. So a column explicitly set to its default value counts as not set, and the server's value wins for it. After the conflict, the server has the record, so the local one becomes an update of it (`_status: 'updated'`, with the locally set columns in `_changed`), and is pushed as one. Later pulls before that push resolve by `_changed`, like any local update. If nothing was set locally, the record is marked as synced. Nothing extra is stored when a record is created, so creating records and scanning tables of unsynced records cost the same as before. A custom `conflictResolver` receives the local record with these columns in `_changed`, and the per-column result as `resolved`.
- LokiJS adapter: when a migration fails, the database is no longer saved. Loki's autosave used to keep running after the failed setup and could save the half-migrated database (for example with a destroyed table's data deleted) while its schema version stayed the old one. Saving stops, as after other fatal errors ([#201](https://github.com/StasDoskalenko/NitromelonDB/pull/201) by @joker-777).
- SQLite adapter: after setting up the database failed, `database.unsafeResetDatabase()` now sets it up from scratch, and `database.readyPromise`, `isReady` and `seed` then behave as on a fresh install. On native and Node, this works after any failed setup: a failed migration, or a corrupt or unrecognized file (Node used to fail with `No driver for tag N`). On Node, it also recovers files too damaged to open ("file is not a database", "malformed"). On web, it works for a database with tables but no schema version; after a failed migration or a corrupt file, the reset still fails (`No wa-sqlite driver with tag N`), as before. Until the database is set up, every other database call fails with the setup error instead of reaching the database. On native, that changes release builds: debug builds stopped at an assertion, but release builds compile it out, so those calls used to run against the database as it was (after a failed migration, still on the old schema).
- SQLite Node adapter (Node.js, Electron, Jest): `unsafeResetDatabase()` on a file-backed database no longer breaks other connections to the same file ([#172](https://github.com/StasDoskalenko/NitromelonDB/issues/172)). It used to delete and recreate the file, which failed with `EBUSY` on Windows and elsewhere left the other connections on the deleted file, reading stale data until their next write failed with `SQLITE_READONLY_DBMOVED`. It now wipes the database in place, like the native adapters. In one transaction, it drops every table and view and sets up the new schema, so other connections see either the old database or the new one, never one without tables. It then runs `VACUUM` (skipped if another connection is still reading after the busy timeout). A corrupt database file can't be wiped in place, so for that case it still recreates the file, as before. (A file too damaged to open at all still can't be reset through the adapter, also as before.)
- The deprecated `@action` decorator no longer throws `Cannot read properties of undefined (reading 'table')` when it decorates a method of a `Collection` subclass. It now gets the table name when the method runs, like `@writer` and `@reader` ([#84](https://github.com/StasDoskalenko/NitromelonDB/issues/84)). Its deprecation warning now names `@action` ("Use @writer instead") instead of `Database.action()`, which `@action` users never call directly. Still once per app run and only in development.
- Android: release builds with R8 (`minifyEnabled`, which Expo SDK 58 now turns on by default) no longer abort on the first database open with `ClassNotFoundException: com.nitromelondb.NativeDatabasePath`. The library now ships consumer ProGuard rules that keep the classes and methods its C++ code finds by name over JNI.
- Sync: With `_unsafeBatchPerCollection`, pulled changes are now committed in batches one after another, each prepared right before it is committed, instead of all at once. Before, every batch was prepared up front and committed concurrently, so a failed batch left an arbitrary subset applied and the rest prepared in the record cache. Now a failed batch leaves the following ones untouched; the batches committed before it stay committed, as before. Deleted records are also cleaned up before the changes are applied instead of concurrently, so a failed cleanup no longer lets batches commit after the sync writer has returned. Observers are notified once per pull instead of once per table and batch ([#196](https://github.com/StasDoskalenko/NitromelonDB/pull/196) by @joker-777).
- Sync: a pulled `created` record that was deleted locally now stays deleted, and the deletion is pushed, as for a pulled `updated` record. Before, the library assumed an earlier sync was interrupted and recreated the record, so the deletion was lost. This happened in a common flow with servers that split `created` and `updated` by `server_created_at`, as Backend.md suggests: create a record, sync, delete it, sync. The app's next pull returns the records it just pushed as `created` ([#202](https://github.com/StasDoskalenko/NitromelonDB/pull/202), [#208](https://github.com/StasDoskalenko/NitromelonDB/pull/208) by @joker-777).

### Performance

- Sync: `markLocalChangesAsSynced` and applying pulled changes to locally deleted records now take linear time in the number of local changes, instead of quadratic. Pushed records are looked up in a Map by table and id instead of scanning `affectedRecords`, and the locally deleted ids are kept in a Set. This speeds up syncs with many local changes or deletions ([#183](https://github.com/StasDoskalenko/NitromelonDB/issues/183), [#192](https://github.com/StasDoskalenko/NitromelonDB/pull/192) by @joker-777).
- iOS/Android/Windows: `batch()` (and so every write, including sync) now hands the encoded operations to native code straight from the JS arrays (`batchJSI`), instead of turning each batch into a JSON string first. On large syncs, those strings fragmented Hermes' heap, and the next large query paid for it in garbage collection: during this release's development, a query returning ~50,000 records right after syncing them took 2.4 s instead of 0.16 s (as fast as in 0.31.1 again now). Native builds without `batchJSI` keep using `batchJSON` ([#209](https://github.com/StasDoskalenko/NitromelonDB/pull/209)).
- `database.experimentalBatchNotifications()` now merges all changes made within it into one notification (one call per `experimentalSubscribe` subscriber, one emission per changed collection) instead of replaying one notification per batch ([#196](https://github.com/StasDoskalenko/NitromelonDB/pull/196) by @joker-777).

### Changes

- Docs: the README and `examples/benchmark/README.md` publish current numbers against WatermelonDB 0.28, with and without JSI, measured on the iOS simulator with Release builds: 1.9× / 4.9× faster for an initial sync of a fresh install, 1.4× / 2.4× for many small syncs, and 1.2× / 1.8× for bulk writes and deletes. The one gap those numbers had, a single query returning ~50,000 records right after a large sync, is fixed in this release (`batchJSI`, see Performance): it's now 1.2× faster than WatermelonDB with JSI. The raw results are in `examples/benchmark/results/2026-11-07-ios/`.
- New [`examples/sync-server`](https://github.com/StasDoskalenko/NitromelonDB/tree/master/examples/sync-server): a reference sync backend in TypeScript (Hono and SQLite) that follows every rule in [Sync / Backend](https://github.com/StasDoskalenko/NitromelonDB/blob/master/docs-website/docs/docs/Sync/Backend.md). `src/sync.ts` has no framework dependencies, so it can be copied into an Express, Fastify or Nest backend. The Backend docs now link to it, and recommend sending every pulled record as `updated` (with `sendCreatedAsUpdated: true`): with the suggested `created` / `updated` split by `server_created_at`, the app's own pushed records come back as `created` on its next pull, and a record deleted in between (create, sync, delete, sync) is recreated, so the deletion is lost.
- Docs: the migration guide from WatermelonDB covers the Babel decorators setup that breaks on Expo SDK 56+ and RN 0.87+ (remove the decorators plugin on Expo), and has an optional section on standard decorators, with a prompt for coding agents. The Decorators page covers both modes, and what to do when decorators don't work. `@lazy` examples in the docs are now getters, which are lazy in both modes.
- Docs: the Model page explains why TypeScript model fields need `!`, and how a field's type can drift from its schema column without any error (optional columns typed without `null`, wrong types that are silently stored as `''` / `0` / `false`, misspelled or removed columns, missing decorators), with how to avoid each today. A plan for checking fields against the schema at compile time is in `plans/typed-schema-fields.md`.
- Examples: NotesApp no longer has a `babel.config.js`. Expo's default Babel setup is all it needs, decorators included.
- Docs: new [Custom Collections](https://github.com/StasDoskalenko/NitromelonDB/blob/master/docs-website/docs/docs/Advanced/CustomCollections.md) page covering `static associatedCollectionClass`, which lets a Model use its own `Collection` subclass for table-level `@writer` / `@reader` methods and named queries.
- Docs: the docs site now publishes [`llms.txt`](https://stasdoskalenko.github.io/NitromelonDB/llms.txt) and [`llms-full.txt`](https://stasdoskalenko.github.io/NitromelonDB/llms-full.txt) for AI coding agents, plus a plain Markdown copy of every page (`.../docs/Writers.md`). They're generated at build time from the same sources and sidebar, so they stay in sync. Every page now also has a meta description.
- Docs: the [Installation](https://stasdoskalenko.github.io/NitromelonDB/docs/Installation) guide's Babel setup for decorators no longer breaks the build ([#182](https://github.com/StasDoskalenko/NitromelonDB/issues/182)). Following it on Expo SDK 56+ or RN 0.87+ failed on every field declared with `!` (`@field('amount') amount!: number`) with `Definitely assigned fields cannot be initialized here, but only in the constructor`. Expo apps now need no Babel setup at all: `babel-preset-expo` already enables decorators with the class field plugins they need, in the right order, and adding `@babel/plugin-proposal-decorators` yourself runs it too early, so delete it from your config. Bare React Native apps need four plugins in a fixed order: `@babel/plugin-proposal-decorators` (`legacy: true`), then `@babel/plugin-transform-class-properties`, `@babel/plugin-transform-private-methods` and `@babel/plugin-transform-private-property-in-object` (all `loose: true`). The guide also no longer asks for a manual R8 keep rule, since the library ships its own.
- Docs: the README's Performance table and `examples/benchmark/README.md` now show v0.32.0-beta.0 against WatermelonDB 0.28, re-measured with and without JSI: 2.0× / 4.7× faster for an initial sync of a fresh install, 1.4× / 2.3× for many small syncs, 1.6× / 2.4× for a 50,000-record sync and 1.4× / 2.1× for bulk writes and deletes. A single ~50,000-record query right after a sync is faster too, by how much depends on whether the app was idle before it (1.2× to 4.3× against WatermelonDB with JSI). The stress test's query phase is 10% slower than WatermelonDB without JSI. Raw data in `examples/benchmark/results/2026-11-08-ios-v0.32.0-beta.0/`.
- Docs and examples: the setup guide's adapter now sets `storeWholeNumbersAsIntegers: true`, recommended for new apps, with a note to check raw SQL first (Performance guide) when adding it to an existing app; the migration guide from WatermelonDB recommends it as a step after that check. The library default doesn't change. NotesApp (and NotesApp_windows, which shares its database setup), the TypeScript example and the NitromelonDB benchmark app turn it on, so e2e tests and the benchmarks run the recommended configuration.

### Internal

- iOS sync benchmark in CI (`.github/workflows/perf-ios.yml`): Release builds of both benchmark apps on an iOS simulator run the Sync (5k, 50k), Realistic sync and Stress cards, NitromelonDB interleaved with WatermelonDB 0.28 JSI. A maintainer starts it on a PR by commenting `/perf ios` (👀 means it started): that re-runs the PR's own `pull_request` run of the workflow, so the PR's code never runs with master's cache scope, and a separate `workflow_run` workflow (`perf-comments.yml`) posts a PR comment with every metric, the ratio to WatermelonDB, and how that ratio changed from master's latest run. It also runs on every merge to master that touches the library or the benchmark, and the docs Performance page charts the results next to the Android flashlight ones. Anyone else's `/perf ios` gets a reply asking a maintainer to start it, and the Android flashlight PR comment now reminds contributors they can request it. The Android flashlight PR comment moves to `perf-comments.yml` too: posted from the PR's own CI run, it failed on every fork PR with `Resource not accessible by integration`, since those runs get a read-only token. The Android and iOS publish jobs share `scripts/ci-publish-benchmark.sh`, which retries a rejected push to the `benchmarks` branch, and fill in their own key on the commit's record.
- Benchmark apps: on iOS, `run-sync-trials.mjs` now launches the app with a `-benchAutorun` launch argument; the app runs the card by itself and POSTs the result back (`shared/autorun.ts`), along with the engine it used. A run costs the app launch plus the benchmark, instead of a Maestro flow: 8 Sync runs took 26 s on a Mac, where each used to take ~40 s (~2.5 min on a CI runner). `--driver maestro` keeps the old way, which Android and the mass-delete card still use.
- CI: ccache now actually caches iOS compiles. `scripts/ccache-clang` didn't pass React Native's ccache settings (`sloppiness = modules,…`), so ccache refused every compile Xcode ran (CI reported 100% "uncacheable calls") and never saved a cache.
- Benchmark apps: `run-sync-trials.mjs` and `run-flashlight.mjs` open the card's tile on the Home screen first. Since the apps moved to a Home tile grid, every scripted run had failed with `Element not found: sync-size-…`.
- NotesApp syncs with `examples/sync-server` (a Sync button in the header), and a new Maestro flow, `maestro/sync.yaml`, checks both directions on iOS and Android in CI: a note created on the server shows up on the device, and a note created on the device reaches the server. `yarn start:notes-app` in `examples/sync-server` starts the server with the NotesApp schema.
- End-to-end sync tests (`yarn test:sync-e2e`, new `Sync end-to-end` CI job on Linux): real `Database` instances on the SQLite (Node) and LokiJS adapters sync over HTTP with `examples/sync-server`. They cover each numbered rule in the Backend docs, conflicting edits on two devices with `409` and retry, edit vs. delete in both orders, lost push responses, offline devices, migration syncs, and a seeded random test on three devices that checks every device ends up with what the server has, with no deletion undone and nothing lost. A `test.failing` case documents the deletion being lost when the server sends records as `created`.
- Native: removed `deleteDatabaseFile()` from the iOS, Android and Windows platform code ([#91](https://github.com/StasDoskalenko/NitromelonDB/issues/91)). Nothing called it, and its three implementations disagreed on when to throw (Android and Windows never did, despite the documented contract). Resetting a database stays in place on the open connection.
- `yarn test` now also runs on Windows in CI (`JavaScript tests (Windows)`), so the SQLite Node adapter's Windows-only fixes (drive-letter paths, file handles blocking deletes) are covered ([#90](https://github.com/StasDoskalenko/NitromelonDB/issues/90)).
- `yarn test:babel-docs` (run in CI) compiles and runs a decorated model through the bare React Native and Expo Babel configs shown in the Installation guide and the Standard decorators page, read from the docs themselves, so the documented setup can't silently break again ([#182](https://github.com/StasDoskalenko/NitromelonDB/issues/182)).
- iOS sync benchmark in CI: steadier numbers on noisy runners. Other VMs on a GitHub Actions runner slowed runs down by up to ~30% within one job, enough to flag a PR with a 17% "regression" that wasn't there. The PR comment now compares each app's best run (slowdowns only ever add time) with the median ratio next to it, headlines the geometric mean of NitromelonDB's speedups over WatermelonDB JSI on Sync 5k, Sync 50k, Realistic sync and the stress test, and flags a metric only when it's more than 5% below every one of master's last 10 runs. Runs per app go from 8 to 10 (Sync, Realistic sync) and 3 to 5 (stress test). Each card also records the app's CPU time, which other VMs don't inflate (the app tells the runner when it starts, so launching isn't counted), and each job runs a fixed JS and SQLite workload (`scripts/runner-baseline.mjs`) before and after the cards, so absolute times can be compared across jobs. The Performance page charts best runs, the overall speedup, and the runner baseline.
- Dependency security fixes (Dependabot): none of these reach the published library, they're in the example apps, the docs site and the library's dev tooling. The example Expo apps (NotesApp and both benchmark apps) move to the latest SDK 58 patch (`expo` 58.0.23, React Native 0.88.1), whose CLI no longer depends on `zod`, and pick up `node-forge` 1.4.3; `glob` 13 and `minimatch` 10, which Expo's tooling still asks for, are overridden to `glob` 14 / `minimatch` 11, the first fixed releases (Expo only calls `glob`/`globSync`/`globStream` and minimatch's `Minimatch` class, which those versions keep; `@expo/fingerprint` picks the same files before and after). NotesApp_windows gets `qs` 6.16.2, `body-parser` 1.20.9 and `minimatch` 11, docs-website `serialize-javascript` 7.1.4. The library root drops two unused or replaceable dev dependencies, `babel-plugin-module-resolver` (unused) and `rimraf` (`scripts/make.mjs` now uses `fs-extra`'s `removeSync`), which removes the last `glob` 9 / `minimatch` 8, and overrides `minimatch` 10 to 11. `extract-zip` (two high symlink path traversal advisories, no fixed release) is replaced in NotesApp_windows by an in-repo stub that throws if called: its only user, puppeteer-core 5 (through RNW's e2e automation and webdriverio 6), loads it but only calls it to unpack a downloaded Chromium, which the WinAppDriver-based e2e never does. Left open, with no fixed release: `deepmerge` (low; it's gone from the Expo apps with the SDK patch).
- Performance page: the iOS benchmark's absolute times are adjusted for each CI machine's speed by default, measured by WatermelonDB 0.28 in the same job (it never changes and runs in the same simulator), with a toggle back to raw times. On the recorded runs this halves the run-to-run variation of the 50k sync and fetch charts, so a slower CI machine no longer looks like a regression. The host-side runner baseline (`scripts/runner-baseline.mjs`) isn't used for this: it runs in Node outside the simulator, and adjusting by it made the variation larger. Its chart is replaced by the machine factor.
- CI: NotesApp's iOS and Android e2e builds run in their own jobs (`NotesApp iOS (build)`, `NotesApp Android (build)`) and pass the Release app to the jobs that test it as an artifact: `NotesApp iOS (Maestro)`, `NotesApp Android (Maestro)` and the flashlight perf run, now its own job (`NotesApp Android (flashlight)`). A flaky flow or perf run re-runs only its own job instead of the build too, and the Android e2e and flashlight runs no longer wait for each other.
- iOS CI: the native tests and the NotesApp / benchmark e2e jobs pick an available iPhone simulator on the newest iOS runtime (`scripts/pick-ios-simulator.sh`), and wait up to 3 minutes for one to show up, instead of asking for `iPhone 17` by name (a run failed with no simulator matching it). The `pagination-seed` flow gives its scroll to the last note 90 s instead of 25 s: each failed lookup before a swipe takes 6 to 8 s on a CI simulator, so 25 s allowed only four swipes.

## 0.31.1 - 2026-10-12

### Fixes

- `experimentalDetectNestedWriters` now catches a nested `write()` / `read()` without `callWriter()` / `callReader()` after **any** `await` inside the outer writer/reader (a `fetch()`, a timer, a helper function, a `.then()` chain), not only on the same JS turn or right after a NitromelonDB query/write ([#154](https://github.com/StasDoskalenko/NitromelonDB/issues/154)). It throws when the outer writer/reader actually waits for the nested one (awaits it, returns it, chains on it) -- the case that deadlocks. A nested writer it doesn't wait for (fire-and-forget) no longer throws; it just queues behind the outer one, as it would with the flag off. Observers reacting to a writer's changes by starting their own writer are never treated as nested. To follow the writer through `await`s, the flag uses `AsyncLocalStorage` on Node (including Jest), TC39 `AsyncContext` where available, and elsewhere (Hermes, browsers) wraps `Promise.prototype.then` while the flag is on, Zone.js-style. Verified on Hermes in the example app (`maestro/nested-writers.yaml`). Nothing changes with the flag off. Meant for development and tests: the docs now recommend `experimentalDetectNestedWriters: __DEV__` and list the measured overhead on Hermes.

### Changes

- Fewer runtime dependencies, smaller installs. `nitromelondb` no longer depends on `wa-sqlite` (a GitHub tarball URL dependency, ~15 MB installed for every app, including React Native apps that never use the web adapter) or `sql-escape-string`. The few wa-sqlite JavaScript files the web worker uses (MIT licensed) now ship inside the package, byte-for-byte and hash-verified against the pinned upstream commit in CI, next to the wasm binary that was already bundled. SQL string quoting is now a small built-in function with the same output. Nothing changes for web users: the adapter, `web.wasmUrl`, `web.workerFactory`, and Metro/bundler setup work the same, and existing browser databases open unchanged (same WASM and VFS code). If your app imports `wa-sqlite` itself, add it to your own `package.json`; it is no longer installed as a dependency of `nitromelondb`.

## 0.31.0 - 2026-10-06

### New features

- [Web] `SQLiteAdapter` now uses wa-sqlite's Asyncify build in a dedicated worker, backed by `IDBBatchAtomicVFS`. The browser adapter keeps the existing `nitromelondb/adapters/sqlite` import and supports the native SQLite contract, including migrations, batches, record caching, local storage, reset, and optimized sync JSON import.
- `Collection.findAndObserveOrNull(id)`: like `findAndObserve(id)`, but emits `null` instead of erroring when the record doesn't exist, so a missing record no longer throws out of `withObservables`. It also emits the record once it's created (e.g. by sync) and emits `null` instead of completing when it's deleted. `findAndObserve` is unchanged.
- `Q.sortBy()` accepts `Q.unsafeSqlExpr()` on SQLite adapters, e.g. `Q.sortBy(Q.unsafeSqlExpr('CAST(image_id AS INTEGER)'), Q.desc)`. LokiJS rejects it with a clear error.
- Adapters can implement an optional `tablesWithLocalChanges(tableNames, callback)`, which sync uses to skip tables without local changes. `SQLiteAdapter` implements it; other adapters keep checking every table.

### Fixes

- [Android] `native/android/build.gradle` no longer applies `kotlin-android` unconditionally. AGP 9 registers a `kotlin` extension itself and enables built-in Kotlin support by default, so the explicit apply collided with it ("Cannot add extension with name 'kotlin'"), making the module unbuildable on AGP 9 projects with no consumer-side workaround. The plugin is now applied only when nothing has registered that extension yet, which also covers AGP 10 (where the `android.builtInKotlin` opt-out is removed).
- Observing a query whose only condition is `Q.unsafeSqlExpr()` / `Q.unsafeLokiExpr()` (including inside `Q.and` / `Q.or`) no longer throws `Illegal clause sql` when the table changes, e.g. during sync. The same goes for a `Q.on` nested inside `Q.and` / `Q.or`, which used to throw `Illegal Q.on`. Such queries now re-run on change instead of being matched in JavaScript ([WatermelonDB#1679](https://github.com/Nozbe/WatermelonDB/discussions/1679), approach from [WatermelonDB#1977](https://github.com/Nozbe/WatermelonDB/pull/1977)).
- `yarn install` no longer fails on Yarn Classic (`fatal: not a git repository`) or on Yarn 4 projects that don't allowlist git dependencies. The `wa-sqlite` dependency now points at a GitHub tarball of the same pinned commit instead of a git URL. The installed files are the same.
- The dev-mode "The writer/reader you're trying to run (unnamed) can't be performed yet..." warning is less noisy and more useful: a single slow writer/reader with several things queued behind it used to print one warning per queued item (each armed its own 1500ms timer); now it warns at most once per running writer/reader, naming it, once something has been waiting behind it for 1500ms -- including when it only gets stuck late (e.g. a nested `write()` without `callWriter()` after a slow `await`). Undescribed `database.write(fn)`/`database.read(fn)` calls now fall back to the function's own name, then (dev only) to the name of the function that called `write()`/`read()`, instead of always saying "unnamed"; `useWriter`/`useAtomicWriter` now pass a description too. Measured on a workload of 3 slow writers + 30 uncoordinated writer/reader callers: 3 warnings now vs 32 before (and 32 on upstream WatermelonDB) for the identical workload -- see the new "Competing writers/readers" card in `examples/benchmark`.

### Performance

- Internal caches (`KeyedSharedSubscribable`'s per-column-set subscribable map, the `@date` decorator's memoization cache) now self-prune dead entries via a new `WeakValueCache` utility (`Map<K, WeakRef<V>>` + `FinalizationRegistry`, with a tiered fallback for engines without native `WeakRef`/`FinalizationRegistry` support), instead of growing forever for the life of the process.
- [iOS][Android] Real OS memory-pressure signals (`didReceiveMemoryWarningNotification` on iOS; `ComponentCallbacks2`/`onTrimMemory`, filtered to critical levels, on Android) now proactively trigger that pruning via a new Nitro `onMemoryWarning` callback, instead of the previously-stubbed `platform::onMemoryAlert` doing nothing.
- The native prepared-statement cache (`Database::cachedStatements_`) is now a bounded, 50-entry LRU instead of growing forever for the life of a connection — `Collection#query()`'s dynamic `where()` conditions inline every distinct filter value directly into the cached SQL string, so this could grow without bound over an app's lifetime.
- [Android] Stopped unconditionally forcing `pragma temp_store = memory` (which pushed `CREATE INDEX`/`ORDER BY` spill/`VACUUM`/migration scratch space onto the heap instead of disk). SQLite now gets a real, app-sandboxed temp directory (`context.getCacheDir()`, resolved via JNI once at startup) instead; the old pragma is kept only as an automatic fallback if that resolution fails.
- [iOS][Android] The native low-memory alert added in 0.30.1-alpha.0 now also releases SQLite's own internal memory directly (`sqlite3_db_release_memory`), not just JS-side caches — the alert previously reached JS but never told SQLite itself to give anything back.
- SQLite adapters: large batches (1,000+ operations on a table) no longer drop and recreate every index in the schema. Recreating an index scans and sorts the whole table, so for chunked sync into a table that already has data, every chunk paid for the entire table. Sync got quadratically slower as the table grew. Now only the tables the batch writes to are considered, and their indices are recreated only when the batch has at least as many operations as the table has rows, which is the case where it's still faster (e.g. a bulk load into an empty table). On web (wa-sqlite), where the adapter can't check row counts without delaying the batch behind later calls, large batches no longer recreate indices at all. That costs up to ~20% only on one-shot bulk loads into an empty table. In Node, syncing 100k records in 2,000-record chunks: initial pull 2.3s → 1.1s, update pull 3.6s → 1.3s.
- iOS/Android/Windows: record queries (`fetch()`, `observe()`, and the reads `synchronize()` does before applying remote changes) no longer copy every row through Nitro's `AnyMap` on the way to JS. Rows are now read into compact positional vectors and turned into JS objects in one pass, with one property key per column instead of one per cell. In the new sync benchmark (`examples/benchmark`: 12-column records, 2,000 per `synchronize()` call, Release build, 10–20 interleaved runs per size), `synchronize()` + fetch is 14–23% faster, `fetch()` is 37–61% faster, and peak process memory is 56–154 MB (14–27%) lower. That's level with WatermelonDB's JSI adapter, and ahead of it for fetches. `Q.unsafeSqlQuery(...).unsafeFetchRaw()` gets the same path.
- `Query.markAllAsDeleted()` / `Query.destroyAllPermanently()` are dramatically faster and no longer scale with how many records match: previously each matching record was deleted individually (one `database.batch()` call, i.e. one transaction, per record), then a full row fetch per matching record even after that was batched into one transaction. Now every backend (SQLite native/iOS/Android/Windows, sqlite-node, sqlite-wasm, LokiJS) resolves and deletes matching records in a single operation via a new `DatabaseAdapter#destroyMatching()` method, and clearing a whole table (`collection.query().destroyAllPermanently()`) can take SQLite's own page-truncation fast path instead of deleting row by row. Run `yarn benchmark:destroy-all` for a real, reproducible old-vs-new timing comparison against a real SQLite database (e.g. ~1.6s vs ~11ms clearing 5,000 rows on a MacBook -- see `src/adapters/__tests__/sqliteTests/destroyAll.benchmark.js`). If you maintain a fully custom `DatabaseAdapter` (not one of the three built-in ones) that doesn't implement `destroyMatching()` yet, this still works -- it transparently falls back to the previous id-resolve-then-batch approach and logs one console warning -- but implementing it (see its doc comment in `src/adapters/type.ts`) gets you the same speedup.
- Sync in apps with many tables is no longer slower than upstream WatermelonDB. The native prepared-statement cache was capped at 50 statements; a sync runs several statements per table, in the same order every time, so apps with more than a few tables re-prepared almost every statement of every sync. With 80 tables, sync took ~45% longer in the library than on WatermelonDB (discussion #109). The cap now scales with the schema (100 + 10 per table, up to 2,000). A memory warning now also clears the cache.
- Sync no longer pays a fixed cost per table on every call. Tables whose pulled changeset is empty are skipped instead of being read (incremental strategy; replacement still processes every table), and on SQLite one query finds the tables with local changes instead of three calls per table. With 80 tables, an empty pull takes 0.5 ms instead of 3.8 ms in Node.

### Changes

- Docs: rewrote Installation and Migrating from WatermelonDB as one short path per platform and removed outdated steps. Pro Tips now explains how to open the database on Android now that Android Studio's Database Inspector can't see it.

### Internal

- `plans/single-source-of-truth.md`: a design plan (not implemented) for detecting SQL changes made outside `Database.batch()`'s own JS-side bookkeeping — either a different connection/process writing to the same file, or raw SQL run via `unsafeExecuteMultiple` on our own connection.
- Memory-pressure trimming (the WeakValueCache-based caches and the native `sqlite3_db_release_memory` call added in 0.30.1) now logs when it actually runs — `logger.debug` on the JS side (`[Memory] <cache>: pruned N dead entries (...)`, `[Memory] Low memory signal received, notifying N listener(s)`), native `consoleLog`/`Logger` on iOS/Android — mirroring MMKV's debug logging for its own memory-warning handler, so the mechanism's activity is actually visible instead of silent.
- Dependabot cleanup across the example apps and docs site — none of these ship in the published `nitromelondb` package:
  - `examples/NotesApp_windows`: `@xmldom/xmldom` 0.7.13 → 0.8.15 (GHSA-2v35-w6hq-6mfw, uncontrolled recursion DoS) and `js-yaml` 4.x → 4.3.2 (GHSA-2883-xcg3-v3hh, uncontrolled CPU on empty merge sources), both dev-only transitives.
  - `docs-website`: `minimatch` → 3.1.5, `js-yaml` (4.x) → 4.3.2, `ws` → 8.21.3, `path-to-regexp` (0.1.x) → 0.1.13, `serialize-javascript` 6 → 7.1.1 — all Docusaurus build-time transitives, none shipped in the generated site.
  - Root toolchain: `tmp` 0.0.33 → 0.2.7 (GHSA-ph9p-34f9-6g65, path traversal), pulled in transitively via `inquirer` → `external-editor`.
  - `examples/typescript`: dropped the unmaintained `tsd-check` dev dependency (its only use was a single `expectType` call, replaced with a local type-only helper), clearing its `braces`/`got`/`yargs-parser`/`decode-uri-component` advisory chain.
- `yarn test:native-unit` builds and runs standalone C++ unit tests (`native/tests`) against the vendored SQLite, now in CI. The first covers the statement cache.

## 0.30.0 - 2026-09-02

### Highlights

- Published package types, `exports`, `rxjs` peer, and Nitro peer range so a WatermelonDB → NitromelonDB swap does not need `tsconfig` path hacks.

### BREAKING CHANGES

- Minimum supported Node.js version is now 22.x (required by React Native 0.87)
- [iOS] Minimum deployment target is now iOS 15.1
- [Android] Minimum SDK version is now 24
- [iOS] CocoaPods spec renamed from `WatermelonDB` to `NitromelonDB`. Autolinking picks up the pod. Bridging-header imports, if you have them, are `#import <NitromelonDB/WatermelonDB.h>`.
- [iOS] `simdjson` is vendored in `native/vendor/simdjson` and compiled into the `NitromelonDB` pod. Remove any hand-copied `pod 'simdjson'` Podfile lines; do not add `pod 'NitromelonDB'` either.
- [SQLite][RN] iOS/Android SQLite is Nitro-only. NativeModules interop (`{ jsi: false }`) is removed. The old React Native architecture (Paper / the legacy bridge) is not supported. Windows still uses the JSI installer. Web and Electron keep the Node/better-sqlite3 dispatcher (`makeDispatcher/index.ts` / `index.web.ts`).
- [SQLite][RN] Removed the leftover NativeModule SQLite stack: iOS `WMDatabaseBridge` / `WMDatabaseDriver` / FMDB, and the Android Java `WMDatabaseBridge` / `WMDatabase` / `WMDatabaseDriver` APIs. Random IDs use `Nitromelon.getRandomIds()` on Nitro. Android `WatermelonDBPackage` still installs the database path and closes SQLite on JS reload.
- [Android] Removed `native/android-jsi` (`WatermelonDBJSIPackage`, `libwatermelondb-jsi.so`). Drop `include ':watermelondb-jsi'` and `WatermelonDBJSIPackage` from the app. Nitro autolinks. Native turbo-sync JSON injection uses `com.nozbe.watermelondb.NitromelonNative.provideSyncJson`.
- [Nitro] The `NitromelonDatabase` HybridObject now exposes the full SQLite adapter API (`initialize`, `find`, `query`, `batchJSON`, …) as typed Nitrogen methods. The `ping()` / `nativeEngine` smoke-test API is removed. iOS/Android no longer install `nativeWatermelonCreateAdapter` JSI bindings.
- The npm package is now `nitromelondb` (was `@nozbe/watermelondb`). Update install commands and imports (`yarn add nitromelondb`, `import { Database } from 'nitromelondb'`).
- **Windows:** the UWP Paper `WMDatabaseBridge` JSI installer is removed. `{ jsi: false }` is rejected on Windows the same as iOS/Android.
- Android Java/JNI package renamed from `com.nozbe.watermelondb` to `com.nitromelondb`. Update any R8/Proguard keep rule (`-keep class com.nitromelondb.** { *; }`) and any direct `NitromelonNative.provideSyncJson` imports. The test harness package `com.nozbe.watermelonTest` is now `com.nitromelondb.test`.
- iOS native sources moved from `native/ios/WatermelonDB/` to `native/ios/NitromelonDB/`. The public umbrella header is now `#import <NitromelonDB/NitromelonDB.h>` (was `#import <NitromelonDB/WatermelonDB.h>`). The C turbo-sync entry point remains `watermelondbProvideSyncJson`.

### New features

- [Database] `new Database({ experimentalDetectNestedWriters: true })` throws immediately when a reader/writer is called from another without `callWriter()`/`callReader()`, instead of deadlocking. Detection covers the same JS turn and the continuation after Watermelon adapter awaits (`find` / `query` / `batch`).
- [Electron] Added `RemoteAdapter` so SQLite can run in Electron's main process over IPC (or any serializable transport). Cherry-picked from [Nozbe/WatermelonDB#1859](https://github.com/Nozbe/WatermelonDB/pull/1859) by [@feznyng](https://github.com/feznyng)
- [Expo] First-class Expo support: config plugin (`app.plugin.js`) for development builds, EAS Build, and EAS Update. Add `"nitromelondb"` to `app.json` `plugins`. Replaces `@morrowdigital/watermelondb-expo-plugin` (Android JSI wiring is not used; SQLite is Nitro). Optional `{ "excludeSimArch": true }`.
- Documented **Observability**: nested-writer deadlocks, stuck reader/writer queue warnings, and routing logs into your APM.
- **Windows:** React Native Windows New Architecture (RNW 0.84 / WinAppSDK) uses Nitro SQLite. Autolinking points at `native/windows`. Apps spread `windowsAppDependencies()` from `nitromelondb/windows-autolink` so `react-native-nitro-modules` is not searched for a Windows project it does not ship.
- `useRecord`/`useQuery`/`useObservable` hooks (`nitromelondb/hooks` or `nitromelondb/react`) as a hooks-based alternative to `withObservables`. Built on the existing Rx-free `experimentalSubscribe*` methods; re-renders on record/query changes without cloning records — see [docs](https://stasdoskalenko.github.io/NitromelonDB/docs/Hooks).
- `useWriter(model, writer)` hook: a stable callback that runs `writer` inside `model.database.write()`, with `writer`'s first argument typed as the concrete `Model` subclass passed in. Tracks `isPending`/`error` for you, doesn't require `writer` to be memoized (the latest one passed in is always the one that runs), and stops touching `isPending`/`error` (without cancelling the write itself) if the component unmounts before it settles — see [docs](https://stasdoskalenko.github.io/NitromelonDB/docs/Hooks#usewriter--writing-anchored-to-a-record).
- `useAtomicWriter(modelClass, record, builder)` hook: the narrower sibling of `useWriter` for the single most common write — pass a `record` and it updates it, leave it out (or pass `null`/`undefined`) and it creates a new one of `modelClass` instead. No free-form writer function, just the same field-setting `builder` `.create()`/`.update()` already take, which keeps the Writer to nothing but field assignments (no risk of slow/unrelated logic stalling every other write in the app). Resolves the database itself via `useDatabase()` context, so a `<DatabaseProvider>` is required — see [docs](https://stasdoskalenko.github.io/NitromelonDB/docs/Hooks#useatomicwriter--updating-or-creating-one-record-nothing-else).
- `useObservable` now returns `[value, { hasEmitted, error }]` instead of a bare value, so callers can tell "still on the default" apart from a real emission, and see if the observable errored.
- `Database#resetObservablesCache()` / `Collection#resetObservablesCache()`: forces every actively-subscribed `Query` observer to drop its cached last emission and refetch. Call this yourself after mutating data outside Watermelon's write path (raw SQL, `unsafeExecute`, or any manual table wipe that doesn't go through `unsafeResetDatabase()`) so already-subscribed observers pick up the change instead of going stale — see [docs](https://stasdoskalenko.github.io/NitromelonDB/docs/CRUD#logging-out--switching-users).
- `Database#get()` now also accepts a Model class (`database.get(Comment)`), not just a table name string (`database.get('comments')`). `TableName<T>` is just `string` underneath, so the string form infers nothing and a typo'd table name only fails at runtime; passing the class instead infers `Collection<T>` for real, since the class is a genuine, checked value. Fully backwards compatible — the string form still works exactly as before.
- `new Database({ seed })`, built with `databaseSeed()` (`nitromelondb/Database/seed`): seeds initial/demo data via an array of `{ schemaVersion, run }` steps, each tied to the schema version it was written against — the same way a migration's `toVersion` is — instead of an independent counter you have to remember to bump. A step runs at most once, ever, once the database has actually reached its `schemaVersion` (immediately for a fresh install on the latest schema, after migrating for an existing install catching up); deliberately kept separate from schema migrations rather than folded into them, since `run` can freely be async (`await fetch(...)`, read a file, etc.) where a migration step can't. Every `write()`/`read()`/`batch()` call and every direct `Collection`/`Query` read (`find()`, `query().fetch()`, `query().fetchCount()`, `observe*()`/`experimentalSubscribe*()`, etc.) issued after construction is queued until every pending step resolves — no more hand-rolled "seed in a data hook" pattern with its own idempotency flag and its own race against the first render. In development, an access that has to wait logs a warning once, since it usually means something is touching the database earlier than intended. A step can also declare `retries` (0 by default) to retry immediately, in-process, that many extra times before being treated as a real failure — for a step whose `run` is occasionally flaky (e.g. a network fetch) rather than reliably broken. A failing step (retries exhausted, if any) is reported via `onError` (with which `schemaVersion` failed) or `logger.error` if omitted, and doesn't get the database stuck, nor run later steps — that step (and everything after it) is simply retried on the next launch. `Database#unsafeResetDatabase()` reapplies `seed` once the reset itself is done and resolves only once that's finished too — the reset already wipes the durable marker tracking which steps ran (same underlying adapter-level local storage the reset's own contract already says it clears), so this just follows through on what that already implies instead of silently leaving seeded data un-reapplied after a reset; pass `{ reapplySeed: false }` to opt out for a particular reset (e.g. a "wipe everything" debug action, as opposed to a logout/login). Progress is logged (`[Database] Running seed step for schema version N` / `... completed`, and a warning per failed retry attempt) the same way schema setup/migrations already are, so seeding isn't a silent step in your startup logs. `onDone({ durationMs, stepsRun })` fires once every pending step for a run has succeeded (never alongside `onError`) — `durationMs` covers just the pending-steps loop, and `stepsRun` is which schema versions actually ran (not ones skipped as already-applied), for telemetry beyond just "did it finish."
- `useDatabaseReady(database)` (`nitromelondb/hooks` or `nitromelondb/react`) is now documented in [Hooks](https://stasdoskalenko.github.io/NitromelonDB/docs/Hooks#usedatabaseready--gating-your-own-ui-on-readiness) alongside the other hooks (it shipped in an earlier Unreleased entry above but was missing from the hooks guide).
- `Database#readyPromise` / `Database#isReady`: resolves / is `true` once schema setup/migrations and any pending `seed` steps have settled. Purely observational — every read/write already queues correctly without them — for gating your own bootstrap UI (e.g. a splash screen) on readiness explicitly, instead of only letting reads/writes queue silently underneath while your UI renders as if the database were already usable.
- `useDatabaseReady(database)` hook (`nitromelondb/hooks` or `nitromelondb/react`): the `readyPromise`/`isReady` pair above as a boolean, with the unmount/stale-`database`-prop guarding done for you, so a component can gate on it (e.g. `if (!useDatabaseReady(database)) return <LoadingScreen />`) without hand-rolling a `useState`/`useEffect` around `readyPromise` itself.

### Fixes

- [LokiJS] Multitab sync issue fix
- [Android] Added linker flag for building with 16kB page alignment
- [Android] Generate `BuildConfig` under AGP 8+ (fixes `cannot find symbol: BuildConfig`)
- [TS] make catchError visible to typescript
- Stop copying the removed `native/android-jsi` tree in `yarn build` (package publish was failing with ENOENT)
- Run `@babel/plugin-transform-typescript` before class-field plugins so `yarn build` can compile `declare` fields
- Include `README.md` in the published npm package so the registry page is not empty.
- **npm types:** the published `package.json` now points `types` at `index.d.ts`. Ramda `merge` was leaving `"types": "src/index.ts"`, which is not in the tarball.
- **`@json` sanitizers:** `json<T>()` accepts typed sanitizers again (`(source: T) => T`). `memo` on the options object is optional.
- **`Model.id`:** assigning `record.id = 'custom'` inside `create()` / `prepareCreate()` works. It throws after create instead of silently no-op'ing.
- **Metro / `nitro.json`:** native `require('.../nitro')` resolved to package-root `nitro.json` instead of `nitro/index.js`, so the HybridObject never loaded in release bundles. Requires now use `.../nitro/index`.
- **npm:** compile `.tsx` sources into the published tarball. `react/withDatabase.js` and `react/DatabaseProvider.js` were missing (`import from 'nitromelondb/react'` failed in Metro). The JS build only matched `.ts`/`.js`, while `tsc` still emitted their `.d.ts`.
- **SQLite:** log the underlying error when the Nitromelon HybridObject fails to load, instead of only throwing a follow-on "install react-native-nitro-modules" message.
- **`@json` sanitizers:** input and output types can differ (`(source: string) => string[]`). The previous `Sanitizer<T> = (source: T) => T` rejected real-world sanitizers and made wrapping `json()` fail.
- **Web:** init no longer crashes when `window.performance.now` exists but is not a function (`now.bind is not a function`). Timing falls back to `Date.now`. ([#46](https://github.com/StasDoskalenko/NitromelonDB/issues/46))
- **Windows:** SQLite integration tests run Nitro turbo-sync (`unsafeLoadFromSync` / `provideSyncJson`) instead of expecting those APIs to be missing. Memory URI databases open with `SQLITE_OPEN_URI` and use an in-memory journal so WAL files are not created in a packaged app's cwd. The CI integration app embeds a dev JS bundle (`UseDevBundle=true`) so the suite runs the same DEV assertions as iOS/Android.
- `Query#observeCount()` (throttled, the default) no longer permanently drops the last write in a burst: `throttleTime(250)` was leading-only, so a write landing inside an already-open window was silently discarded until a later, unrelated change happened to flush it. Now uses `{ trailing: true }` so the latest count is always eventually emitted. Also fixed `SharedSubscribable`/`Query#observe`'s underlying `_notify()` to snapshot its subscriber list before iterating — a subscriber unsubscribing itself from inside its own callback (e.g. a one-shot listener) could otherwise skip notifying the subscriber right after it. Reported upstream as [Nozbe/WatermelonDB#1973](https://github.com/Nozbe/WatermelonDB/issues/1973).
- `Database#unsafeResetDatabase()` now calls the above internally for any `Query` observation cache (`SharedSubscribable`/`KeyedSharedSubscribable`) that's still actively subscribed when it runs. Guards against stale/other-user data leaking into a still-mounted component across a logout/login when an app (against the documented contract) leaves a subscription open across a database reset.
- SQLite Node adapter (Windows): fixed two bugs that made every file-backed test fail there. `getPath()` only recognized Unix (`/…`) and `file:` absolute paths, so a Windows drive-letter path (`D:\…`) got `process.cwd()` prepended a second time, producing an unreachable directory. And `DatabaseBridge.setUpWithSchema`/`setUpWithMigrations` leaked a file handle: the driver `initialize()` leaves waiting after a schema/migration error was discarded for a new one without closing it (same root cause as upstream [Nozbe/WatermelonDB#1705](https://github.com/Nozbe/WatermelonDB/issues/1705)). Both were invisible on POSIX (unlinking an open file is a no-op there) but permanently blocked deleting/reopening the file on Windows.
- SQLite Node adapter: added `unsafeCloseConnection()` — there was no way for a Node/Electron consumer to release a database's native handle at all (only `unsafeResetDatabase()`, which closes and immediately reopens). Reuses the same shared-memory-aware `DatabaseDriver.close()` as the leak fix above, so it can't also close a `cache=shared` in-memory connection another tag still depends on. Node/Electron only; native (iOS/Android/Windows Nitro) has no such lifecycle to expose.

### Performance

- `Query#experimentalSubscribeWithColumns`/`observeWithColumns`: multiple subscribers observing the same query with the same `columnNames` (in any order) now share one underlying subscription (and one re-fetch on change) instead of each running its own, via a new `KeyedSharedSubscribable` utility — the same `shareReplay`-style sharing `Query#observe`/`experimentalSubscribe` already got from `SharedSubscribable`.

### Changes

- [Nitro] Native SQLite uses a typed `NitromelonDatabase` HybridObject wrapping the existing C++ `Database`. `react-native-nitro-modules` is an optional peer dependency. The Expo SDK 57 app in `examples/nitro` uses `SQLiteAdapter` with a notes schema, migrations, and a list UI.
- Migrated the JS source from Flow + hand-written `.d.ts` to TypeScript. Implementation under `src/` is now TypeScript, including adapters (SQLite, LokiJS, remote). `yarn typecheck` uses `strict`, `noUnusedLocals`, `noUnusedParameters`, and `exactOptionalPropertyTypes`, and forbids explicit `any`. Tests remain JavaScript.
- ESLint and TypeScript are dedicated required CI jobs on every pull request. Implementation files under `src/` must be TypeScript (JavaScript is only allowed in tests). ESLint uses `@typescript-eslint/recommended` rather than turning core JS rules off by hand.
- Removed the Flow toolchain: `flow-bin`, `eslint-plugin-flowtype`, Babel Flow plugins, `.flowconfig`, and `flow-typed`.
- Metro strips TypeScript for `.ts` sources, and `yarn test:metro-transform` guards that path in CI.
- Updated better-sqlite3 to 13.0.3
- Support for React Native 0.87 and React 19
- Added a [Migrating from WatermelonDB](./docs-website/docs/docs/Migrating.md) guide to the docs site
- Publish docs to GitHub Pages at https://stasdoskalenko.github.io/NitromelonDB/ (docs index: https://stasdoskalenko.github.io/NitromelonDB/docs)
- [iOS] `simdjson` is vendored in `native/vendor/simdjson` and compiled into the `NitromelonDB` pod. Autolinking is enough; remove any hand-copied `pod 'simdjson'` Podfile lines.
- Dropped the `@nozbe/simdjson` npm dependency. Native builds compile the official amalgamation from this repo.
- Dropped the `@nozbe/sqlite` npm dependency. Android and Windows compile the official amalgamation from `native/vendor/sqlite`; iOS still links the system sqlite3.
- Docs site version badge tracks the npm package (including alpha/beta). It had stayed on `0.28.0` through the `0.30.0` prereleases.
- README and docs use the Nitromelon icon, link to full documentation right after the intro, and credit the original WatermelonDB.
- `rxjs` is a peer dependency (`^7.8.0`) as well as a dependency, so Yarn can hoist the host copy.
- `react-native-nitro-modules` peer range is `>=0.35.2` (was `*`).
- Published package includes an `exports` map for `nitromelondb`, `nitromelondb/decorators`, `nitromelondb/adapters/sqlite`, and other directory imports.
- Migration guide: do not retarget `native/android-jsi` or iOS `SupportingFiles` paths; Jest/Metro mocks; Expo plugin is optional on bare RN; New Architecture required, tested on RN 0.83+.
- `RelationId` is exported from the package root.
- Docs: README and the docs site use the horizontal NitromelonDB logo via a GitHub absolute URL.
- Docs no longer tell apps to install `rxjs` by hand. It stays a peer (`^7.8.0`) for hoisting and a dependency so `yarn add nitromelondb` installs it.
- Migration / install docs: remove leftover `pod 'simdjson'` and clarify that the `com.nozbe.watermelondb` Proguard keep rule stays.
- NotesApp: the 100-note demo seed moved from a `useEffect` in `useNotes.ts` (with its own `localStorage` idempotency flag, racing the first render's count subscription) to `database.ts`'s new `seed: { version, run }` option, which now owns that idempotency and ordering.
- NotesApp: rebuilt on top of this release's own hooks. `useNotes.ts`'s hand-rolled `useState`/`useEffect` pair (manual subscribe/unsubscribe, a `cancelled` flag) is now `useQuery` for the page of notes plus `useObservable(query.observeCount())` for the total. Pin/delete moved from a `NotesScreen`-level `deletingIds` `Set` threaded through `NotesList`/`NotesList.windows` as props into `NoteCard` itself, using `useWriter` for `isPending`/`error` per row instead of hand-tracked state (`Note#togglePinned`/`deleteForever` dropped `@writer` since they're now invoked from inside `useWriter`'s own `database.write()`, and nesting would deadlock).
- NotesApp Windows renders the Expo NotesApp `src/` UI (shared screen/components/model). List on Windows is `NotesList.windows.tsx`.
- NotesApp Windows: `yarn metro`, `yarn metro:kill`, `yarn build:debug` / `build:release` / `build:all`, `yarn start:debug` / `start:release`.

### Internal

- Added GitHub Actions release workflows (Prepare Release / Publish Release) with alpha and beta channels. Notes in `CHANGELOG-Unreleased.md` are rolled into the release automatically. npm publish uses OIDC trusted publishing (no `NPM_TOKEN`).
- Updated internal dependencies
- Updated documentation scripts
- [CI] Run JavaScript tests on Node.js 24 only
- [CI] Run iOS tests on macOS 26 / latest stable Xcode / iPhone 17 (iOS 26)
- [CI] Android tests use JDK 21
- [CI] Use latest CocoaPods (1.17) without the old 1.15 / xcodeproj / ethon pins
- Bundle React Native 0.87 with its own Babel preset
- [CI] Weekly `simdjson` bump workflow opens a PR when a newer official amalgamation is available (`scripts/vendor-simdjson.mjs`)
- [CI] Weekly `sqlite` bump workflow opens a PR when a newer official amalgamation is available (`scripts/vendor-sqlite.mjs`)
- Prepare Release accepts version bump `none` so another alpha/beta of the same X.Y.Z does not require picking patch/minor/major.
- Prepare Release skips versions that already have a git tag, GitHub Release, or npm publish, and only reuses a leftover `release/v…` branch when none of those exist.
- Prepare Release folds all same-version alpha/beta changelog entries into one official entry when graduating to a stable release.
- Publish Release uses `setup-node@v6` + Node 24 OIDC as in the npm trusted publishers example (`registry-url`, `package-manager-cache: false`). Failed publishes can be retried from Actions → Publish Release.
- Package `author` is Stanislav Doskalenko.
- Publish Release omits `setup-node` `registry-url` so npm uses OIDC instead of a dummy `NODE_AUTH_TOKEN` (which caused `PUT 404` for a package that already exists).
- Drop leftover FMDB comments and regenerate `native/iosTest` CocoaPods so the Xcode project links `NitromelonDB` (sqlite3 C API), not the old WatermelonDB/FMDB sources.
- Prepare Release: version bump **`promote`** graduates the in-progress alpha/beta to official `X.Y.Z` (changelog fold). Optional **npm dist-tag** dropdown defaults to `none` (channel tags); pick `latest` only when `npm i` should install that version.
- Publish Release authenticates npm OIDC from a `push` to `master` (or manual dispatch). `pull_request_target` merge tokens are rejected by npm (`OIDC token exchange error - package not found`).
- CI: Windows job uses `windows-2025` (VS 2026, SDK 26100, Node 24.19, WinAppDriver). It builds NotesApp and runs the Cavy SQLite integration suite via `@react-native-windows/automation`.
- Example apps use Yarn Classic (`yarn.lock`), not npm `package-lock.json`.
- Windows Nitro `<NitroModules/…>` header map is generated on install / MSBuild (`scripts/windows-nitro-shims.mjs`), not checked in.
- CI: lint GitHub Actions workflows with actionlint and action-validator (`yarn lint:workflows`) in a separate workflow so a broken `ci.yml` still fails checks.
- CI: native/NotesApp jobs wait for ESLint, TypeScript, and JavaScript tests. `concurrency` cancels superseded PR/master runs (including when a PR is closed).
- CI: run NotesApp Maestro e2e on Android from a Release APK (embedded JS, no Metro). Build and test stay on the same job for now.
- NotesApp Maestro: dismiss the IME before tapping Add (API 29 keyboard covers the composer). `softwareKeyboardLayoutMode: resize`. Consecutive adds wait for the new title; pin/delete use space-free testIDs (Android resource-id) and single taps. Pagination scrolls to `Note #100` after inserts.
- NotesApp Windows e2e: `ScrollView` of page-sized cards so new rows stay in the UIA tree. `addNote` types via `browser.keys()` (same WinAppDriver session as every other command) instead of PowerShell SendKeys — SendKeys required `SetForegroundWindow`, which CI's foreground-lock silently refuses, so the title field stayed empty and Add was a no-op. `textVisible` requires `isDisplayed()`. Windows list keeps off-tree UIA anchors for titles/pin/delete.
- NotesApp `title-input` is a normal controlled `TextInput` (`value={title}`) on every platform again. It had been made uncontrolled on Windows only (shadow `titleRef`, `defaultValue`, a `setTimeout`-dispatched Add button) to route around PowerShell SendKeys dropping lowercase characters — a WinAppDriver bug, not a reason to change the production component, and it stayed that way even after SendKeys was replaced by `browser.keys()` above. That made it the actual cause of the remaining flakiness (`onChangeText` doesn't reliably fire for driver-injected input on an uncontrolled field), which had been getting patched with a growing pile of readback-and-retry-typing logic in `addNote` instead of fixed at the source. Reverting let `addNote`/`deleteNote` shrink to the same click/type/submit/verify shape as `pinNote`, and made the suite both green and consistently faster.
- NotesApp Windows e2e: `environment.js` dumps the full UI Automation tree, a screenshot, and the Root session's top-level window list on any test failure, uploaded as a CI artifact (`ci.yml`) — webdriver command logs only show what was asked for, not what was actually on screen. This is what found the real cause of the last remaining flakiness: GitHub-hosted Windows runners default to a 1024×768 virtual display ([actions/runner-images#2935](https://github.com/actions/runner-images/issues/2935)), smaller than the app's own `appWindow.Resize({1000, 1000})` default — so WinAppDriver could still find and "click" elements past the screen edge, but the click landed on pixels that were never painted (pixel-sampling a failure screenshot showed a hard, exact-pixel unpainted edge). Fixed at the source with `Set-DisplayResolution -Width 1920 -Height 1080 -Force` (a built-in Windows Server `ServerCore` cmdlet, and GitHub's own confirmed-working max resolution) rather than compensating for a small screen from the app side.
- NotesApp Windows: schema v3, 100-note seed, sticky `Q.skip`/`Q.take(20)` pager, and WinAppDriver UI e2e that mirrors the Maestro flows (replacing the Cavy integration host in CI).
- CodeQL: build Java/Kotlin from `native/androidTest` and Swift from `WatermelonTester` so default-setup autobuild is not required.
- Simplified `AGENTS.md` / added Claude Code rules and cwd hooks so agents stop mixing up the library root with `examples/NotesApp`.
- NotesApp: disable the Expo dev menu / FAB / onboarding overlay on launch so Maestro e2e can tap the UI.
- NotesApp: sticky FlashList pager (`Q.skip` + `Q.take(20)`), UI moved under `src/`, Maestro flows for cold start, CRUD, kill-and-relaunch, interaction burst, and pagination.
- Docs: document NotesApp Maestro e2e and call out device e2e as a fork advantage (README + CONTRIBUTING).
- NotesApp Maestro: pagination uses `Q.take` (not `Q.limit`), Load more no longer inserts rows, subscriptions unsubscribe, `sort_order` is used for list order.
- **e2e test coverage (Phase 0)**: Raised iOS XCTest timeout from 100s to 600s, increased Cavy `waitTime` from 4s to 30s, and created `src/adapters/__tests__/sqliteTests/` with `helpers.js`, `index.js`, `migrations.js`, `batches.js`, `concurrency.js`, `cleanup.js`, and `databaseLevel.js`. Wired the new suite into `src/adapters/sqlite/test.js` and `integrationTest.js` so all 5 native consumers (Jest/node, Jest/better-sqlite3, LokiJS, iOS native, Android native, Windows native) run the new file-backed tests.
- Docs Pages workflow builds with Yarn 4 inside `docs-website` (root `yarn docs:build` needs a root install) and only runs when docs-related paths change.
- Migrate the repo and example apps from Yarn Classic to Yarn 4.18 (`node-modules` linker, pinned via `packageManager` / `.yarn/releases`).
- Drop `patch-package` from the library root. There was no root `patches/` directory; the Expo `expo-modules-jsi` workaround stays in the example apps.
- Pin the Babel 7 toolchain (`@babel/core`, `@babel/cli`, plugins, `@babel/runtime`) to the latest 7.x (7.29.7 / 7.29.8).
- Replace the unmaintained `listr` / `listr-input` (used by the `release` and `android:emulator` scripts) with `listr2`. This drops the transitive `ansi-regex@3.0.0` (ReDoS — [GHSA-93q8-gq69-wqmw](https://github.com/advisories/GHSA-93q8-gq69-wqmw)) that Dependabot couldn't patch, along with a chain of other stale sub-dependencies. Dev tooling only; nothing changes for consumers.

## 0.28 - 2025-04-07

### BREAKING CHANGES

- [iOS] Podspec deployment target was bumped from iOS 11 to iOS 12
- [Android] Installation of Android JSI adapter has changed. To migrate, remove `getJSIModulePackage()` override in your `MainApplication.{java,kt}`, and add `new WatermelonDBJSIPackage()` to `getPackages()` override instead. See Installation docs for details.

### New features

- Added `Database#experimentalIsVerbose` option
- Support for React Native 0.74+

### Fixes

- [ts] Improved LocalStorage type definition
- [ts] Add missing .d.ts for experimentalFailsafe decorator
- [migrations] `unsafeExecuteSql` migration is now validate to ensure it ends with a semicolon (#1811)

### Changes

- Minimum supported Node.js version is now 18.x
- Improved Model diagnostic errors now always contain `table#id` of offending record
- Update `better-sqlite3` to 11.x
- Update sqlite (used by Android in JSI mode) to 3.46.0
- [docs] Improved Android installation docs
- [docs] Removed examples from the codebase as they were unmaintained

### Internal

- Update internal dependencies

## 0.27.1 - 2023-10-15

Fix missing Changelog for 0.27 release

## 0.27 - 2023-08-29

### Highlights

**Removed legacy Swift and Kotlin React Native Modules**

Following the addition of new Native Modules in 0.26, we're removing the old implementations. We expect this to simplify installation process and remove a ton of compatibility and configuration issues due to Kotlin version mismatchs and the CocoaPods-Swift issues when using `use_frameworks!` or Expo.

**Experimental React Native Windows support**

WatermelonDB now has _experimental_ support for React Native Windows. See Installation docs for details.

**Introducing Watermelon React**

All React/React Native helpers for Watermelon are now available from a new `@nozbe/watermelodb/react` folder:

- `DatabaseProvider`, `useDatabase`, `withDatabase`
- NEW: `withObservables` - `@nozbe/with-observables` as a separate package is deprecated, and is now bundled with WatermelonDB
- NEW: HOC helpers: `compose`, `withHooks`
- NEW: `<WithObservables />` component, a component version of `withObservables` HOC. Useful when a value being observed is localized to a small part of a larger component, because you can effortlessly narrow down which parts of the component are re-rendered when the value changes without having to extract a new component.

Imports from previous `@nozbe/watermelondb/DatabaseProvider` and `@nozbe/watermelondb/hooks` folders are deprecated and will be removed in a future version.

**Introducing Watermelon Diagnostics**

All debug/dev/diagnostics tools for Watermelon are now available from a new `@nozbe/watermelondb/diagnostics` folder:

- NEW: `censorRaw` - takes a `RawRecord/DirtyRaw` and censors its string values, while preserving IDs, _status, _changed, and numeric/boolean values. Helpful when viewing database contents in context that could expose private user information
- NEW: `diagnoseDatabaseStructure` - analyzes database to find inconsistencies, such as orphaned records (`belongs_to` relations on model that point to records that don't exist) or broken LokiJS database. Use this to find bugs in your data model.
- NEW: `diagnoseSyncConsistency` - compares local database with the server version (contents of first/full sync) to find inconsistencies, missing and excess records. Use this to find bugs in your backend sync implementation.

### BREAKING CHANGES

- `@nozbe/with-observables` is no longer a WatermelonDB dependency. Change your imports to `import { withObservables } from '@nozbe/watermelondb/react'`

Changes unlikely to cause issues:

- [iOS] If `import WatermelonDB` is used in your Swift app (for Turbo sync), remove it and replace with `#import <WatermelonDB/WatermelonDB.h>` in the bridging header
- [iOS] If you use `_watermelonDBLoggingHook`, remove it. No replacement is provided at this time, feel free to contribute if you need this
- [iOS] If you use `-DENABLE_JSLOCK_PERFORMANCE_HACK`, remove it. JSLockPerfHack has been non-functional for some time already, and has now been removed. Please file an issue if you relied on it.

### Deprecations

- Imports from `@nozbe/watermelondb/DatabaseProvider` and `@nozbe/watermelondb/hooks`. Change to `@nozbe/watermelondb/react`

### New features

- New `@experimentalFailsafe` decorator you can apply before `@relation/@immutableRelation` so that if relation points to a record that does not exist, `.fetch()/.observe()` yield `undefined` instead of throwing an error

### Fixes

- [Flow/TS] Improved typing of DatabaseContext
- Fixed `Cannot read property 'getRandomIds' of null`. This error occured if native modules were not correctly installed, however the location of the error caused a lot of confusion.

## 0.26 - 2023-04-28

### Highlights

**New Native Modules**

We're transitioning SQLite adapters for React Native **from Kotlin and Swift to Java and Objective-C**.

This is only a small part of WatermelonDB, yet is responsible for a disproportionate amount of issues
raised, such as Kotlin version conflicts, Expo build failures, CocoaPods use_frameworks! issues. It
makes library installation and updates more complicated for users. It complicates maintenance.
Swift doesn't play nicely with either React Native's legacy Native Module system, nor can it interact
cleanly with C++ (JSI/New Architecture) without going through Objective-C++.

In other words, in the context of a React Native library, the benefit of these modern, nicer to use
languages is far outweighed by the downsides. That's why we (@radex & @rozpierog) decided to rewrite
the iOS and Android implementations to Objective-C and Java respectively.

0.26 is a transition release, and it contains both implementations. If you find a regression caused
by the new bridge, pass `{disableNewBridge: true}` to `new SQLiteAdapter()` **and file an issue**.
We plan to remove the old implementation in 0.27 or 0.28 release.

**New documentation**

We have a brand new documentation page, built with Docusaurus (contributed by @ErickLuizA).

We plan to expand guides, add typing to examples, and add a proper API reference, but we need your
help to do this! See: https://github.com/Nozbe/WatermelonDB/issues/1481

### BREAKING CHANGES

- [iOS] You should remove import of WatermelonDB's `SupportingFiles/Bridging.h` from your app project's `Bridging.h`.
  If this removal causes build issues, please file an issue.
- [iOS] In your Podfile, replace previous WatermelonDB's pod imports with this:

  ```rb
  # Uncomment this line if you're not using auto-linking
  # pod 'WatermelonDB', path: '../node_modules/@nozbe/watermelondb'
  # WatermelonDB dependency
  pod 'simdjson', path: '../node_modules/@nozbe/simdjson', modular_headers: true
  ```
- Removed functions deprecated for 2+ years:
  - `Collection.unsafeFetchRecordsWithSQL()`. Use `.query(Q.unsafeSqlQuery('select * from...')).fetch()` instead.
  - `Database.action()`. Use `Database.write()` instead.
  - `.subAction()`. Use `.callWriter()` instead.
  - `@action` decorator. Use `@writer` instead.

### Deprecations

### New features

- [Android] Added `experimentalUnsafeNativeReuse` option to SQLiteAdapter. See `src/adapters/sqlite/type.js` for more details
- You can now pass an array to `Q.and(conditions)`, `Q.or(conditions)`, `collection.query(conditions)`, `query.extend(conditions)` in addition to spreading multiple arguments
- Added JSDoc comments to many APIs

### Fixes

- Improved resiliency to "Maximum call stack size exceeded" errors
- [JSI] Improved reliability when reloading RCTBridge
- [iOS] Fix "range of supported deployment targets" Xcode warning
- `randomId` uses better randum number generator
- Fixed "no such index" when using non-standard schemas and >1k bulk updates
- Fixes and changes included in `@nozbe/with-observables@1.5.0`
- [Flow] `query.batch([model, falsy])` no longer raises an error

### Performance

- Warning is now given if a large number of arguments is passed to `Q.and, Q.or, Collection.query, Database.batch` instead of a single array
- `randomId()` is now 2x faster on Chrome, 10x faster on Safari, 2x faster on iOS (Hermes)

### Changes

- `randomId`: now also generates upper-case letters
- Simplified CocoaPods/iOS integration
- Docs improvements: SQLite versions, Flow declarations, Installation
- Improved diagnostic warnings and errors: JSI, Writer/Reader
- Remove old diagnostic warnings no longer relevant: `multiple Q.on()s`, `Database`, `LokiJSAdapter`, `SQLiteAdapter`
- Updated `flow-bin` to 0.200. This shouldn't have an impact on you, but could fix or break Flow if you don't have WatermelonDB set to `[declarations]` mode
- Updated `@babel/runtime` to 7.20.13
- Updated `rxjs` to 7.8.0
- Updated `sqlite` (SQLite used on Android in JSI mode) to 3.40.1
- Updated `simdjson` to 3.1.0

### Internal

- Cleaned up QueryDescription, ios folder structure, JSI implementation by splitting them into smaller parts.
- [Android] [jsi] Simplify CMakeLists
- Improve release script

## 0.25.5 - 2023-02-01

- Fix Android auto-linking

## 0.25.4 - 2023-01-31

- [Sync] Improve memory consumption (less likely to get "Maximum callstack exceeded" error)
- [TypeScript] Fix type of `DirtyRaw` to `{ [key: string]: any }` (from `Object`)

## 0.25.3 - 2023-01-30

- Fixed TypeError regression

## 0.25.2 - 2023-01-30

### Fixes

- Fix TypeScript issues (@paulrostorp feat. @enahum)
- Fix compilation on Kotlin 1.7
- Fix regression in Sync that could cause `Record ID xxx#yyy was sent over the bridge, but it's not cached` error

### Internal

- Update internal dependencies
- Fix Android CI
- Improve TypeScript CI

## 0.25.1 - 2023-01-23

- Fix React Native 0.71+ Android broken build

## 0.25 - 2023-01-20

### Highlights

- Fix broken build on React Native 0.71+
- [Expo] Fixes Expo SDK 44+ build errors (@Kudo)
- [JSI] Fix an issue that sometimes led to crashing app upon database close

### BREAKING CHANGES

- [Query] `Q.where(xxx, undefined)` will now throw an error. This is a bug fix, since comparing to
  undefined was never allowed and would either error out or produce a wrong result in some cases.
  However, it could technically break an app that relied on existing buggy behavior
- [JSI+Swift] If you use `watermelondbProvideSyncJson()` native iOS API, you might need to add `import WatermelonDB`

### New features

- [adapters] Adapter objects can now be distinguished by checking their `static adapterType`
- [Query] New `Q.includes('foo')` query for case-sensitive exact string includes comparison
- [adapters] Adapter objects now returns `dbName`
- [Sync] Replacement Sync - a new advanced sync feature. Server can now send a full dataset (same as
  during initial sync) and indicate with `{ experimentalStrategy: 'replacement' }` that instead of applying a diff,
  local database should be replaced with the dataset sent. Local records not present in the changeset
  will be deleted. However, unlike clearing database and logging in again, unpushed local changes
  (to records that are kept after replacement) are preserved. This is useful for recovering from a
  corrupted local database, or as a hack to deal with very large state changes such that server doesn't
  know how to efficiently send incremental changes and wants to send a full dataset instead. See docs
  for more details.
- [Sync] Added `onWillApplyRemoteChanges` callback

### Performance

- [LokiJS] Updated Loki with some performance improvements
- [iOS] JSLockPerfHack now works on iOS 15
- [Sync] Improved performance of processing large pulls
- Improved `@json` decorator, now with optional `{ memo: true }` parameter

### Changes

- [Docs] Added additional Android JSI installation step

### Fixes

- [TypeScript] Improve typings: add unsafeExecute method, localStorage property to Database
- [android] Fixed compilation on some setups due to a missing `<cassert>` import
- [sync] Fixed marking changes as synced for users that don't keep globally unique (only per-table unique) IDs
- Fix `Model.experimentalMarkAsDeleted/experimentalDestroyPermanently()` throwing an error in some cases
- Fixes included in updated `withObservables`

## 0.24 - 2021-10-28

### BREAKING CHANGES

- `Q.experimentalSortBy`, `Q.experimentalSkip`, `Q.experimentalTake` have been renamed to `Q.sortBy`, `Q.skip`, `Q.take` respectively
- **RxJS has been updated to 7.3.0**. If you're not importing from `rxjs` in your app, this doesn't apply to you. If you are, read RxJS 7 breaking changes: https://rxjs.dev/deprecations/breaking-changes

### New features

- **LocalStorage**. `database.localStorage` is now available
- **sortBy, skip, take** are now available in LokiJSAdapter as well
- **Disposable records**. Read-only records that cannot be saved in the database, updated, or deleted and only exist for as long as you keep a reference to them in memory can now be created using `collection.disposableFromDirtyRaw()`. This is useful when you're adding online-only features to an otherwise offline-first app.
- [Sync] `experimentalRejectedIds` parameter now available in push response to allow partial rejection of an otherwise successful sync

### Fixes

- Fixes an issue when using Headless JS on Android with JSI mode enabled - pass `usesExclusiveLocking: true` to SQLiteAdapter to enable
- Fixes Typescript annotations for Collection and adapters/sqlite

## 0.23 - 2021-07-22

This is a big release to WatermelonDB with new advanced features, great performance improvements, and important fixes to JSI on Android.

Please don't get scared off the long list of breaking changes - they are all either simple Find&Replace renames or changes to internals you probably don't use. It shouldn't take you more than 15 minutes to upgrade to 0.23.

### BREAKING CHANGES

- **iOS Installation change**. You need to add this line to your Podfile: `pod 'simdjson', path: '../node_modules/@nozbe/simdjson'`
- Deprecated `new Database({ actionsEnabled: false })` options is now removed. Actions are always enabled.
- Deprecated `new SQLiteAdapter({ synchronous: true })` option is now removed. Use `{ jsi: true }` instead.
- Deprecated `Q.unsafeLokiFilter` is now removed. Use `Q.unsafeLokiTransform((raws, loki) => raws.filter(raw => ...))` instead.
- Deprecated `Query.hasJoins` is now removed
- Changes to `LokiJSAdapter` constructor options:
  - `indexedDBSerializer` -> `extraIncrementalIDBOptions: { serializeChunk, deserializeChunk }`
  - `onIndexedDBFetchStart` -> `extraIncrementalIDBOptions: { onFetchStart }`
  - `onIndexedDBVersionChange` -> `extraIncrementalIDBOptions: { onversionchange }`
  - `autosave: false` -> `extraLokiOptions: { autosave: false }`
- Changes to Internal APIs. These were never meant to be public, and so are unlikely to affect you:
  - `Model._isCommited`, `._hasPendingUpdate`, `._hasPendingDelete` have been removed and changed to `Model._pendingState`
  - `Collection.unsafeClearCache()` is no longer exposed
- Values passed to `adapter.setLocal()` are now validated to be strings. This is technically a bug fix, since local storage was always documented to only accept strings, however applications may have relied on this lack of validation. Adding this validation was necessary to achieve consistent behavior between SQLiteAdapter and LokiJSAdapter
- `unsafeSql` passed to `appSchema` will now also be called when dropping and later recreating all database indices on large batches. A second argument was added so you can distinguish between these cases. See Schema docs for more details.
- **Changes to sync change tracking**. The behavior of `record._raw._changed` and `record._raw._status` (a.k.a. `record.syncStatus`) has changed. This is unlikely to be a breaking change to you, unless you're writing your own sync engine or rely on these low-level details.
  - Previously, \_changed was always empty when \_status=created. Now, \_changed is not populated during initial creation of a record, but a later update will add changed fields to \_changed. This change was necessary to fix a long-standing Sync bug.

### Deprecations

- `database.action(() => {})` is now deprecated. Use `db.write(() => {})` instead (or `db.read(() => {})` if you only need consistency but are not writing any changes to DB)
- `@action` is now deprecated. Use `@writer` or `@reader` instead
- `.subAction()` is now deprecated. Use `.callReader()` or `.callWriter()` instead
- `Collection.unsafeFetchRecordsWithSQL()` is now deprecated. Use `collection.query(Q.unsafeSqlQuery("select * from...")).fetch()` instead.

### New features

- `db.write(writer => { ... writer.batch() })` - you can now call batch on the interface passed to a writer block
- **Fetching record IDs and unsafe raws.** You can now optimize fetching of queries that only require IDs, not full cached records:
  - `await query.fetchIds()` will return an array of record ids
  - `await query.unsafeFetchRaw()` will return an array of unsanitized, unsafe raw objects (use alongside `Q.unsafeSqlQuery` to exclude unnecessary or include extra columns)
  - advanced `adapter.queryIds()`, `adapter.unsafeQueryRaw` are also available
- **Raw SQL queries**. New syntax for running unsafe raw SQL queries:
  - `collection.query(Q.unsafeSqlQuery("select * from tasks where foo = ?", ['bar'])).fetch()`
  - You can now also run `.fetchCount()`, `.fetchIds()` on SQL queries
  - You can now safely pass values for SQL placeholders by passing an array
  - You can also observe an unsafe raw SQL query -- with some caveats! refer to documentation for more details
- **Unsafe raw execute**. You can now execute arbitrary SQL queries (SQLiteAdapter) or access Loki object directly (LokiJSAdapter) using `adapter.unsafeExecute` -- see docs for more details
- **Turbo Login**. You can now speed up the initial (login) sync by up to 5.3x with Turbo Login. See Sync docs for more details.
- New diagnostic tool - **debugPrintChanges**. See Sync documentation for more details

### Performance

- The order of Q. clauses in a query is now preserved - previously, the clauses could get rearranged and produce a suboptimal query
- [SQLite] `adapter.batch()` with large numbers of created/updated/deleted records is now between 16-48% faster
- [LokiJS] Querying and finding is now faster - unnecessary data copy is skipped
- [jsi] 15-30% faster querying on JSC (iOS) when the number of returned records is large
- [jsi] up to 52% faster batch creation (yes, that's on top of the improvement listed above!)
- Fixed a performance bug that caused observed items on a list observer with `.observeWithColumns()` to be unnecessarily re-rendered just before they were removed from the list

### Changes

- All Watermelon console logs are prepended with a 🍉 tag
- Extra protections against improper use of writers/readers (formerly actions) have been added
- Queries with multiple top-level `Q.on('table', ...)` now produce a warning. Use `Q.on('table', [condition1, condition2, ...])` syntax instead.
- [jsi] WAL mode is now used

### Fixes

- [jsi] Fix a race condition where commands sent to the database right after instantiating SQLiteAdapter would fail
- [jsi] Fix incorrect error reporting on some sqlite errors
- [jsi] Fix issue where app would crash on Android/Hermes on reload
- [jsi] Fix IO errors on Android
- [sync] Fixed a long-standing bug that would cause records that are created before a sync and updated during sync's push to lose their most recent changes on a subsequent sync

### Internal

- Internal changes to SQLiteAdapter:
  - .batch is no longer available on iOS implementation
  - .batch/.batchJSON internal format has changed
  - .getDeletedRecords, destroyDeletedRecords, setLocal, removeLocal is no longer available
- encoded SQLiteAdapter schema has changed
- LokiJSAdapter has had many internal changes

## 0.22 - 2021-05-07

### BREAKING CHANGES

- [SQLite] `experimentalUseJSI: true` option has been renamed to `jsi: true`

### Deprecations

- [LokiJS] `Q.unsafeLokiFilter` is now deprecated and will be removed in a future version.
  Use `Q.unsafeLokiTransform((raws, loki) => raws.filter(raw => ...))` instead.

### New features

- [SQLite] [JSI] `jsi: true` now works on Android - see docs for installation info

### Performance

- Removed dependency on rambdax and made the util library smaller
- Faster withObservables

### Changes

- Synchronization: `pushChanges` is optional, will not calculate local changes if not specified.
- withObservables is now a dependency of WatermelonDB for simpler installation and consistent updates. You can (and generally should) delete `@nozbe/with-observables` from your app's package.json
- [Docs] Add advanced tutorial to share database across iOS targets - @thiagobrez
- [SQLite] Allowed callbacks (within the migrationEvents object) to be passed so as to track the migration events status ( onStart, onSuccess, onError ) - @avinashlng1080
- [SQLite] Added a dev-only `Query._sql()` method for quickly extracting SQL from Queries for debugging purposes

### Fixes

- Non-react statics hoisting in `withDatabase()`
- Fixed incorrect reference to `process`, which can break apps in some environments (e.g. webpack5)
- [SQLite] [JSI] Fixed JSI mode when running on Hermes
- Fixed a race condition when using standard fetch methods alongside `Collection.unsafeFetchRecordsWithSQL` - @jspizziri
- withObservables shouldn't cause any RxJS issues anymore as it no longer imports RxJS
- [Typescript] Added `onSetUpError` and `onIndexedDBFetchStart` fields to `LokiAdapterOptions`; fixes TS error - @3DDario
- [Typescript] Removed duplicated identifiers `useWebWorker` and `useIncrementalIndexedDB` in `LokiAdapterOptions` - @3DDario
- [Typescript] Fix default export in logger util

## 0.21 - 2021-03-24

### BREAKING CHANGES

- [LokiJS] `useWebWorker` and `useIncrementalIndexedDB` options are now required (previously, skipping them would only trigger a warning)

### New features

- [Model] `Model.update` method now returns updated record
- [adapters] `onSetUpError: Error => void` option is added to both `SQLiteAdapter` and `LokiJSAdapter`. Supply this option to catch initialization errors and offer the user to reload or log out
- [LokiJS] new `extraLokiOptions` and `extraIncrementalIDBOptions` options
- [Android] Autolinking is now supported.
  - If You upgrade to `<= v0.21.0` **AND** are on a version of React Native which supports Autolinking, you will need to remove the config manually linking WatermelonDB.
  - You can resolve this issue by **REMOVING** the lines of config from your project which are _added_ in the `Manual Install ONLY` section of the [Android Install docs](https://nozbe.github.io/WatermelonDB/Installation.html#android-react-native).

### Performance

- [LokiJS] Improved performance of launching the app

### Changes

- [LokiJS] `useWebWorker: true` and `useIncrementalIndexedDB: false` options are now deprecated. If you rely on these features, please file an issue!
- [Sync] Optional `log` passed to sync now has more helpful diagnostic information
- [Sync] Open-sourced a simple SyncLogger you can optionally use. See docs for more info.
- [SQLiteAdapter] `synchronous:true` option is now deprecated and will be replaced with `experimentalUseJSI: true` in the future. Please test if your app compiles and works well with `experimentalUseJSI: true`, and if not - file an issue!
- [LokiJS] Changed default autosave interval from 250 to 500ms
- [Typescript] Add `experimentalNestedJoin` definition and `unsafeSqlExpr` clause

### Fixes

- [LokiJS] Fixed a case where IndexedDB could get corrupted over time
- [Resilience] Added extra diagnostics for when you encounter the `Record ID aa#bb was sent over the bridge, but it's not cached` error and a recovery path (LokiJSAdapter-only). Please file an issue if you encounter this issue!
- [Typescript] Fixed type on OnFunction to accept `and` in join
- [Typescript] Fixed type `database#batch(records)`'s argument `records` to accept mixed types

### Internal

- Added an experimental mode where a broken database state is detected, further mutations prevented, and the user notified

## 0.20 - 2020-10-05

### BREAKING CHANGES

This release has unintentionally broken RxJS for some apps using `with-observables`. If you have this issue, please update `@nozbe/with-observables` to the latest version.

### New features

- [Sync] Conflict resolution can now be customized. See docs for more details
- [Android] Autolinking is now supported
- [LokiJS] Adapter autosave option is now configurable

### Changes

- Interal RxJS imports have been refactor such that rxjs-compat should never be used now
- [Performance] Tweak Babel config to produce smaller code
- [Performance] LokiJS-based apps will now take up to 30% less time to load the database (id and unique indicies are generated lazily)

### Fixes

- [iOS] Fixed crash on database reset in apps linked against iOS 14 SDK
- [LokiJS] Fix `Q.like` being broken for multi-line strings on web
- Fixed warn "import cycle" from DialogProvider (#786) by @gmonte.
- Fixed cache date as instance of Date (#828) by @djorkaeffalexandre.

## 0.19 - 2020-08-17

### New features

- [iOS] Added CocoaPods support - @leninlin
- [NodeJS] Introducing a new SQLite Adapter based integration to NodeJS. This requires a
  peer dependency on [better-sqlite3](https://github.com/JoshuaWise/better-sqlite3)
  and should work with the same configuration as iOS/Android - @sidferreira
- [Android] `exerimentalUseJSI` option has been enabled on Android. However, it requires some app-specific setup which is not yet documented - stay tuned for upcoming releases
- [Schema] [Migrations] You can now pass `unsafeSql` parameters to schema builder and migration steps to modify SQL generated to set up the database or perform migrations. There's also new `unsafeExecuteSql` migration step. Please use this only if you know what you're doing — you shouldn't need this in 99% of cases. See Schema and Migrations docs for more details
- [LokiJS] [Performance] Added experimental `onIndexedDBFetchStart` and `indexedDBSerializer` options to `LokiJSAdapter`. These can be used to improve app launch time. See `src/adapters/lokijs/index.js` for more details.

### Changes

- [Performance] findAndObserve is now able to emit a value synchronously. By extension, this makes Relations put into withObservables able to render the child component in one shot. Avoiding the extra unnecessary render cycles avoids a lot of DOM and React commit-phase work, which can speed up loading some views by 30%
- [Performance] LokiJS is now faster (refactored encodeQuery, skipped unnecessary clone operations)

## 0.18 - 2020-06-30

Another WatermelonDB release after just a week? Yup! And it's jam-packed full of features!

### New features

- [Query] `Q.on` queries are now far more flexible. Previously, they could only be placed at the top
  level of a query. See Docs for more details. Now, you can:

  - Pass multiple conditions on the related query, like so:

    ```js
    collection.query(Q.on('projects', [Q.where('foo', 'bar'), Q.where('bar', 'baz')]))
    ```

  - You can place `Q.on` deeper inside the query (nested inside `Q.and()`, `Q.or()`). However, you
    must explicitly list all tables you're joining on at the beginning of a query, using:
    `Q.experimentalJoinTables(['join_table1', 'join_table2'])`.
  - You can nest `Q.on` conditions inside `Q.on`, e.g. to make a condition on a grandchild.
    To do so, it's required to pass `Q.experimentalNestedJoin('parent_table', 'grandparent_table')` at the beginning
    of a query

- [Query] `Q.unsafeSqlExpr()` and `Q.unsafeLokiExpr()` are introduced to allow adding bits of queries
  that are not supported by the WatermelonDB query language without having to use `unsafeFetchRecordsWithSQL()`.
  See docs for more details
- [Query] `Q.unsafeLokiFilter((rawRecord, loki) => boolean)` can now be used as an escape hatch to make
  queries with LokiJSAdapter that are not otherwise possible (e.g. multi-table column comparisons).
  See docs for more details

### Changes

- [Performance] [LokiJS] Improved performance of queries containing query comparisons on LokiJSAdapter
- [Docs] Added Contributing guide for Query language improvements
- [Deprecation] `Query.hasJoins` is deprecated
- [DX] Queries with bad associations now show more helpful error message
- [Query] Counting queries that contain `Q.experimentalTake` / `Q.experimentalSkip` is currently broken - previously it would return incorrect results, but
  now it will throw an error to avoid confusion. Please contribute to fix the root cause!

### Fixes

- [Typescript] Fixed types of Relation

### Internal

- `QueryDescription` structure has been changed.

## 0.17.1 - 2020-06-24

- Fixed broken iOS build - @mlecoq

## 0.17 - 2020-06-22

### New features

- [Sync] Introducing Migration Syncs - this allows fully consistent synchronization when migrating
  between schema versions. Previously, there was no mechanism to incrementally fetch all remote changes in
  new tables and columns after a migration - so local copy was likely inconsistent, requiring a re-login.
  After adopting migration syncs, Watermelon Sync will request from backend all missing information.
  See Sync docs for more details.
- [iOS] Introducing a new native SQLite database integration, rewritten from scratch in C++, based
  on React Native's JSI (JavaScript Interface). It is to be considered experimental, however
  we intend to make it the default (and eventually, the only) implementation. In a later release,
  Android version will be introduced.

       The new adapter is up to 3x faster than the previously fastest `synchronous: true` option,
       however this speedup is only achieved with some unpublished React Native patches.

       To try out JSI, add `experimentalUseJSI: true` to `SQLiteAdapter` constructor.

- [Query] Added `Q.experimentalSortBy(sortColumn, sortOrder)`, `Q.experimentalTake(count)`,
  `Q.experimentalSkip(count)` methods (only availble with SQLiteAdapter) - @Kenneth-KT
- `Database.batch()` can now be called with a single array of models
- [DX] `Database.get(tableName)` is now a shortcut for `Database.collections.get(tableName)`
- [DX] Query is now thenable - you can now use `await query` and `await query.count` instead of `await query.fetch()` and `await query.fetchCount()`
- [DX] Relation is now thenable - you can now use `await relation` instead of `await relation.fetch()`
- [DX] Exposed `collection.db` and `model.db` as shortcuts to get to their Database object

### Changes

- [Hardening] Column and table names starting with `__`, Object property names (e.g. `constructor`), and some reserved keywords are now forbidden
- [DX] [Hardening] QueryDescription builder methods do tighter type checks, catching more bugs, and
  preventing users from unwisely passing unsanitized user data into Query builder methods
- [DX] [Hardening] Adapters check early if table names are valid
- [DX] Collection.find reports an error more quickly if an obviously invalid ID is passed
- [DX] Intializing Database with invalid model classes will now show a helpful error
- [DX] DatabaseProvider shows a more helpful error if used improperly
- [Sync] Sync no longer fails if pullChanges returns collections that don't exist on the frontend - shows a warning instead. This is to make building backwards-compatible backends less error-prone
- [Sync] [Docs] Sync documentation has been rewritten, and is now closer in detail to a formal specification
- [Hardening] database.collections.get() better validates passed value
- [Hardening] Prevents unsafe strings from being passed as column name/table name arguments in QueryDescription

### Fixes

- [Sync] Fixed `RangeError: Maximum call stack size exceeded` when syncing large amounts of data - @leninlin
- [iOS] Fixed a bug that could cause a database operation to fail with an (6) SQLITE_LOCKED error
- [iOS] Fixed 'jsi/jsi.h' file not found when building at the consumer level. Added path `$(SRCROOT)/../../../../../ios/Pods/Headers/Public/React-jsi` to Header Search Paths (issue #691) - @victorbutler
- [Native] SQLite keywords used as table or column names no longer crash
- Fixed potential issues when subscribing to database, collection, model, queries passing a subscriber function with the same identity more than once

### Internal

- Fixed broken adapter tests

## 0.15.1, 0.16.1-fix, 0.16.2 - 2020-06-03

This is a security patch for a vulnerability that could cause maliciously crafted record IDs to
cause all or some of user's data to be deleted. More information available via GitHub security advisory

## 0.16.1 - 2020-05-18

### Changes

- `Database.unsafeResetDatabase()` is now less unsafe — more application bugs are being caught

### Fixes

- [iOS] Fix build in apps using Flipper
- [Typescript] Added type definition for `setGenerator`.
- [Typescript] Fixed types of decorators.
- [Typescript] Add Tests to test Types.
- Fixed typo in learn-to-use docs.
- [Typescript] Fixed types of changes.

### Internal

- [SQLite] Infrastruture for a future JSI adapter has been added

## 0.16 - 2020-03-06

### ⚠️ Breaking

- `experimentalUseIncrementalIndexedDB` has been renamed to `useIncrementalIndexedDB`

#### Low breakage risk

- [adapters] Adapter API has changed from returning Promise to taking callbacks as the last argument. This won't affect you unless you call on adapter methods directly. `database.adapter` returns a new `DatabaseAdapterCompat` which has the same shape as old adapter API. You can use `database.adapter.underlyingAdapter` to get back `SQLiteAdapter` / `LokiJSAdapter`
- [Collection] `Collection.fetchQuery` and `Collection.fetchCount` are removed. Please use `Query.fetch()` and `Query.fetchCount()`.

### New features

- [SQLiteAdapter] [iOS] Add new `synchronous` option to adapter: `new SQLiteAdapter({ ..., synchronous: true })`.
  When enabled, database operations will block JavaScript thread. Adapter actions will resolve in the
  next microtask, which simplifies building flicker-free interfaces. Adapter will fall back to async
  operation when synchronous adapter is not available (e.g. when doing remote debugging)
- [LokiJS] Added new `onQuotaExceededError?: (error: Error) => void` option to `LokiJSAdapter` constructor.
  This is called when underlying IndexedDB encountered a quota exceeded error (ran out of allotted disk space for app)
  This means that app can't save more data or that it will fall back to using in-memory database only
  Note that this only works when `useWebWorker: false`

### Changes

- [Performance] Watermelon internals have been rewritten not to rely on Promises and allow some fetch/observe calls to resolve synchronously. Do not rely on this -- external API is still based on Rx and Promises and may resolve either asynchronously or synchronously depending on capabilities. This is meant as a internal performance optimization only for the time being.
- [LokiJS] [Performance] Improved worker queue implementation for performance
- [observation] Refactored observer implementations for performance

### Fixes

- Fixed a possible cause for "Record ID xxx#yyy was sent over the bridge, but it's not cached" error
- [LokiJS] Fixed an issue preventing database from saving when using `experimentalUseIncrementalIndexedDB`
- Fixed a potential issue when using `database.unsafeResetDatabase()`
- [iOS] Fixed issue with clearing database under experimental synchronous mode

### New features (Experimental)

- [Model] Added experimental `model.experimentalSubscribe((isDeleted) => { ... })` method as a vanilla JS alternative to Rx based `model.observe()`. Unlike the latter, it does not notify the subscriber immediately upon subscription.
- [Collection] Added internal `collection.experimentalSubscribe((changeSet) => { ... })` method as a vanilla JS alternative to Rx based `collection.changes` (you probably shouldn't be using this API anyway)
- [Database] Added experimental `database.experimentalSubscribe(['table1', 'table2'], () => { ... })` method as a vanilla JS alternative to Rx-based `database.withChangesForTables()`. Unlike the latter, `experimentalSubscribe` notifies the subscriber only once after a batch that makes a change in multiple collections subscribed to. It also doesn't notify the subscriber immediately upon subscription, and doesn't send details about the changes, only a signal.
- Added `experimentalDisableObserveCountThrottling()` to `@nozbe/watermelondb/observation/observeCount` that globally disables count observation throttling. We think that throttling on WatermelonDB level is not a good feature and will be removed in a future release - and will be better implemented on app level if necessary
- [Query] Added experimental `query.experimentalSubscribe(records => { ... })`, `query.experimentalSubscribeWithColumns(['col1', 'col2'], records => { ... })`, and `query.experimentalSubscribeToCount(count => { ... })` methods

## 0.15 - 2019-11-08

### Highlights

This is a **massive** new update to WatermelonDB! 🍉

- **Up to 23x faster sync**. You heard that right. We've made big improvements to performance.
  In our tests, with a massive sync (first login, 45MB of data / 65K records) we got a speed up of:

  - 5.7s -> 1.2s on web (5x)
  - 142s -> 6s on iOS (23x)

  Expect more improvements in the coming releases!

- **Improved LokiJS adapter**. Option to disable web workers, important Safari 13 fix, better performance,
  and now works in Private Modes. We recommend adding `useWebWorker: false, experimentalUseIncrementalIndexedDB: true` options to the `LokiJSAdapter` constructor to take advantage of the improvements, but please read further changelog to understand the implications of this.
- **Raw SQL queries** now available on iOS and Android thanks to the community
- **Improved TypeScript support** — thanks to the community

### ⚠️ Breaking

- Deprecated `bool` schema column type is removed -- please change to `boolean`
- Experimental `experimentalSetOnlyMarkAsChangedIfDiffers(false)` API is now removed

### New featuers

- [Collection] Add `Collection.unsafeFetchRecordsWithSQL()` method. You can use it to fetch record using
  raw SQL queries on iOS and Android. Please be careful to avoid SQL injection and other pitfalls of
  raw queries
- [LokiJS] Introduces new `new LokiJSAdapter({ ..., experimentalUseIncrementalIndexedDB: true })` option.
  When enabled, database will be saved to browser's IndexedDB using a new adapter that only saves the
  changed records, instead of the entire database.

  **This works around a serious bug in Safari 13** (https://bugs.webkit.org/show_bug.cgi?id=202137) that causes large
  databases to quickly balloon to gigabytes of temporary trash

  This also improves performance of incremental saves, although initial page load or very, very large saves
  might be slightly slower.

  This is intended to become the new default option, but it's not backwards compatible (if enabled, old database
  will be lost). **You're welcome to contribute an automatic migration code.**

  Note that this option is still experimental, and might change in breaking ways at any time.

- [LokiJS] Introduces new `new LokiJSAdapter({ ..., useWebWorker: false })` option. Before, web workers
  were always used with `LokiJSAdapter`. Although web workers may have some performance benefits, disabling them
  may lead to lower memory consumption, lower latency, and easier debugging. YMMV.
- [LokiJS] Added `onIndexedDBVersionChange` option to `LokiJSAdapter`. This is a callback that's called
  when internal IDB version changed (most likely the database was deleted in another browser tab).
  Pass a callback to force log out in this copy of the app as well. Note that this only works when
  using incrementalIDB and not using web workers
- [Model] Add `Model._dangerouslySetRawWithoutMarkingColumnChange()` method. You probably shouldn't use it,
  but if you know what you're doing and want to live-update records from server without marking record as updated,
  this is useful
- [Collection] Add `Collection.prepareCreateFromDirtyRaw()`
- @json decorator sanitizer functions take an optional second argument, with a reference to the model

### Fixes

- Pinned required `rambdax` version to 2.15.0 to avoid console logging bug. In a future release we will switch to our own fork of `rambdax` to avoid future breakages like this.

### Improvements

- [Performance] Make large batches a lot faster (1.3s shaved off on a 65K insert sample)
- [Performance] [iOS] Make large batch inserts an order of magnitude faster
- [Performance] [iOS] Make encoding very large queries (with thousands of parameters) 20x faster
- [Performance] [LokiJS] Make batch inserts faster (1.5s shaved off on a 65K insert sample)
- [Performance] [LokiJS] Various performance improvements
- [Performance] [Sync] Make Sync faster
- [Performance] Make observation faster
- [Performance] [Android] Make batches faster
- Fix app glitches and performance issues caused by race conditions in `Query.observeWithColumns()`
- [LokiJS] Persistence adapter will now be automatically selected based on availability. By default,
  IndexedDB is used. But now, if unavailable (e.g. in private mode), ephemeral memory adapter will be used.
- Disabled console logs regarding new observations (it never actually counted all observations) and
  time to query/count/batch (the measures were wildly inaccurate because of asynchronicity - actual
  times are much lower)
- [withObservables] Improved performance and debuggability (update withObservables package separately)
- Improved debuggability of Watermelon -- shortened Rx stacks and added function names to aid in understanding
  call stacks and profiles
- [adapters] The adapters interface has changed. `query()` and `count()` methods now receive a `SerializedQuery`, and `batch()` now takes `TableName<any>` and `RawRecord` or `RecordId` instead of `Model`.
- [Typescript] Typing improvements
  - Added 3 missing properties `collections`, `database` and `asModel` in Model type definition.
  - Removed optional flag on `actionsEnabled` in the Database constructor options since its mandatory since 0.13.0.
  - fixed several further typing issues in Model, Relation and lazy decorator
- Changed how async functions are transpiled in the library. This could break on really old Android phones
  but shouldn't matter if you use latest version of React Native. Please report an issue if you see a problem.
- Avoid `database` prop drilling in the web demo

## 0.14.1 - 2019-08-31

Hotfix for rambdax crash

- [Schema] Handle invalid table schema argument in appSchema
- [withObservables] Added TypeScript support ([changelog](https://github.com/Nozbe/withObservables/blob/master/CHANGELOG.md))
- [Electron] avoid `Uncaught ReferenceError: global is not defined` in electron runtime ([#453](https://github.com/Nozbe/WatermelonDB/issues/453))
- [rambdax] Replaces `contains` with `includes` due to `contains` deprecation https://github.com/selfrefactor/rambda/commit/1dc1368f81e9f398664c9d95c2efbc48b5cdff9b#diff-04c6e90faac2675aa89e2176d2eec7d8R2209

## 0.14.0 - 2019-08-02

### New features

- [Query] Added support for `notLike` queries 🎉
- [Actions] You can now batch delete record with all descendants using experimental functions `experimentalMarkAsDeleted` or `experimentalDestroyPermanently`

## 0.13.0 - 2019-07-18

### ⚠️ Breaking

- [Database] It is now mandatory to pass `actionsEnabled:` option to Database constructor.
  It is recommended that you enable this option:

  ```js
  const database = new Database({
    adapter: ...,
    modelClasses: [...],
    actionsEnabled: true
  })
  ```

  See `docs/Actions.md` for more details about Actions. You can also pass `false` to maintain
  backward compatibility, but this option **will be removed** in a later version

- [Adapters] `migrationsExperimental` prop of `SQLiteAdapter` and `LokiJSAdapter` has been renamed
  to `migrations`.

### New features

- [Actions] You can now batch deletes by using `prepareMarkAsDeleted` or `prepareDestroyPermanently`
- [Sync] Performance: `synchronize()` no longer calls your `pushChanges()` function if there are no
  local changes to push. This is meant to save unnecessary network bandwidth. ⚠️ Note that this
  could be a breaking change if you rely on it always being called
- [Sync] When setting new values to fields on a record, the field (and record) will no longer be
  marked as changed if the field's value is the same. This is meant to improve performance and avoid
  unnecessary code in the app. ⚠️ Note that this could be a breaking change if you rely on the old
  behavior. For now you can import `experimentalSetOnlyMarkAsChangedIfDiffers` from
  `@nozbe/watermelondb/Model/index` and call if with `(false)` to bring the old behavior back, but
  this will be removed in the later version -- create a new issue explaining why you need this
- [Sync] Small perf improvements

### Improvements

- [Typescript] Improved types for SQLite and LokiJS adapters, migrations, models, the database and the logger.

## 0.12.3 - 2019-05-06

### Changes

- [Database] You can now update the random id schema by importing
  `import { setGenerator } from '@nozbe/watermelondb/utils/common/randomId'` and then calling `setGenerator(newGenenerator)`.
  This allows WatermelonDB to create specific IDs for example if your backend uses UUIDs.
- [Typescript] Type improvements to SQLiteAdapter and Database
- [Tests] remove cleanup for react-hooks-testing-library@0.5.0 compatibility

## 0.12.2 - 2019-04-19

### Fixes

- [TypeScript] 'Cannot use 'in' operator to search for 'initializer'; decorator fix

### Changes

- [Database] You can now pass falsy values to `Database.batch(...)` (false, null, undefined). This is
  useful in keeping code clean when doing operations conditionally. (Also works with `model.batch(...)`)
- [Decorators]. You can now use `@action` on methods of any object that has a `database: Database`
  property, and `@field @children @date @relation @immutableRelation @json @text @nochange` decorators on
  any object with a `asModel: Model` property.
- [Sync] Adds a temporary/experimental `_unsafeBatchPerCollection: true` flag to `synchronize()`. This
  causes server changes to be committed to database in multiple batches, and not one. This is NOT preferred
  for reliability and performance reasons, but it works around a memory issue that might cause your app
  to crash on very large syncs (>20,000 records). Use this only if necessary. Note that this option
  might be removed at any time if a better solution is found.

## 0.12.1 - 2019-04-01

### ⚠️ Hotfix

- [iOS] Fix runtime crash when built with Xcode 10.2 (Swift 5 runtime).

  **⚠️ Note**: You need to upgrade to React Native 0.59.3 for this to work. If you can't upgrade
  React Native yet, either stick to Xcode 10.1 or manually apply this patch:
  https://github.com/Nozbe/WatermelonDB/pull/302/commits/aa4e08ad0fa55f434da2a94407c51fc5ff18e506

### Changes

- [Sync] Adds basic sync logging capability to Sync. Pass an empty object to `synchronize()` to populate it with diagnostic information:
  ```js
  const log = {}
  await synchronize({ database, log, ...})
  console.log(log.startedAt)
  ```
  See Sync documentation for more details.

## 0.12.0 - 2019-03-18

### Added

- [Hooks] new `useDatabase` hook for consuming the Database Context:
  ```js
  import { useDatabase } from '@nozbe/watermelondb/hooks'
  const Component = () => {
    const database = useDatabase()
  }
  ```
- [TypeScript] added `.d.ts` files. Please note: TypeScript definitions are currently incomplete and should be used as a guide only. **PRs for improvements would be greatly appreciated!**

### Performance

- Improved UI performance by consolidating multiple observation emissions into a single per-collection batch emission when doing batch changes

## 0.11.0 - 2019-03-12

### Breaking

- ⚠️ Potentially BREAKING fix: a `@date` field now returns a Jan 1, 1970 date instead of `null` if the field's raw value is `0`.
  This is considered a bug fix, since it's unexpected to receive a `null` from a getter of a field whose column schema doesn't say `isOptional: true`.
  However, if you relied on this behavior, this might be a breaking change.
- ⚠️ BREAKING: `Database.unsafeResetDatabase()` now requires that you run it inside an Action

### Bug fixes

- [Sync] Fixed an issue where synchronization would continue running despite `unsafeResetDatabase` being called
- [Android] fix compile error for kotlin 1.3+

### Other changes

- Actions are now aborted when `unsafeResetDatabase()` is called, making reseting database a little bit safer
- Updated demo dependencies
- LokiJS is now a dependency of WatermelonDB (although it's only required for use on the web)
- [Android] removed unused test class
- [Android] updated ktlint to `0.30.0`

## 0.10.1 - 2019-02-12

### Changes

- [Android] Changed `compile` to `implementation` in Library Gradle file
  - ⚠️ might break build if you are using Android Gradle Plugin <3.X
- Updated `peerDependency` `react-native` to `0.57.0`
- [Sync] Added `hasUnsyncedChanges()` helper method
- [Sync] Improved documentation for backends that can't distinguish between `created` and `updated` records
- [Sync] Improved diagnostics / protection against edge cases
- [iOS] Add missing `header search path` to support **ejected** expo project.
- [Android] Fix crash on android < 5.0
- [iOS] `SQLiteAdapter`'s `dbName` path now allows you to pass an absolute path to a file, instead of a name
- [Web] Add adaptive layout for demo example with smooth scrolling for iOS

## 0.10.0 - 2019-01-18

### Breaking

- **BREAKING:** Table column `last_modified` is no longer automatically added to all database tables. If
  you don't use this column (e.g. in your custom sync code), you don't have to do anything.
  If you do, manually add this column to all table definitions in your Schema:
  ```
  { name: 'last_modified', type: 'number', isOptional: true }
  ```
  **Don't** bump schema version or write a migration for this.

### New

- **Actions API**.

  This was actually released in 0.8.0 but is now documented.
  With Actions enabled, all create/update/delete/batch calls must be wrapped in an Action.

  To use Actions, call `await database.action(async () => { /* perform writes here */ }`, and in
  Model instance methods, you can just decorate the whole method with `@action`.

  This is necessary for Watermelon Sync, and also to enable greater safety and consistency.

  To enable actions, add `actionsEnabled: true` to `new Database({ ... })`. In a future release this
  will be enabled by default, and later, made mandatory.

  See documentation for more details.

- **Watermelon Sync Adapter** (Experimental)

  Added `synchronize()` function that allows you to easily add full synchronization capabilities to
  your Watermelon app. You only need to provide two fetch calls to your remote server that conforms
  to Watermelon synchronization protocol, and all the client-side processing (applying remote changes,
  resolving conflicts, finding local changes, and marking them as synced) is done by Watermelon.

  See documentation for more details.

- **Support caching for non-global IDs at Native level**

## 0.9.0 - 2018-11-23

### New

- Added `Q.like` - you can now make queries similar to SQL `LIKE`

## 0.8.0 - 2018-11-16

### New

- Added `DatabaseProvider` and `withDatabase` Higher-Order Component to reduce prop drilling
- Added experimental Actions API. This will be documented in a future release.

### Fixes

- Fixes crash on older Android React Native targets without `jsc-android` installed

## 0.7.0 - 2018-10-31

### Deprecations

- [Schema] Column type 'bool' is deprecated — change to 'boolean'

### New

- Added support for Schema Migrations. See documentation for more details.
- Added fundaments for integration of Danger with Jest

### Changes

- Fixed "dependency cycle" warning
- [SQLite] Fixed rare cases where database could be left in an unusable state (added missing transaction)
- [Flow] Fixes `oneOf()` typing and some other variance errors
- [React Native] App should launch a little faster, because schema is only compiled on demand now
- Fixed typos in README.md
- Updated Flow to 0.85

## 0.6.2 - 2018-10-04

### Deprecations

- The `@nozbe/watermelondb/babel/cjs` / `@nozbe/watermelondb/babel/esm` Babel plugin that ships with Watermelon is deprecated and no longer necessary. Delete it from your Babel config as it will be removed in a future update

### Refactoring

- Removed dependency on `async` (Web Worker should be ~30KB smaller)
- Refactored `Collection` and `simpleObserver` for getting changes in an array and also adds CollectionChangeTypes for differentiation between different changes
- Updated dependencies
- Simplified build system by using relative imports
- Simplified build package by outputting CJS-only files

## 0.6.1 - 2018-09-20

### Added

- Added iOS and Android integration tests and lint checks to TravisCI

### Changed

- Changed Flow setup for apps using Watermelon - see docs/Advanced/Flow.md
- Improved documentation, and demo code
- Updated dependencies

### Fixed

- Add quotes to all names in sql queries to allow keywords as table or column names
- Fixed running model tests in apps with Watermelon in the loop
- Fixed Flow when using Watermelon in apps

## 0.6.0 - 2018-09-05

Initial release of WatermelonDB
