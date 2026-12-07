### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [SQLite] Native (iOS/Android/Windows Nitro): an SQLite error while setting up a new database or in `unsafeResetDatabase()` no longer crashes the app (`std::abort()`), which could happen on every launch while the cause lasted (a full disk on first launch, a lock held by another connection). The error now reaches JS, so `onSetUpError` runs, and has an `error.code`: `database_full`, `database_busy`, `database_io`, `database_corrupt`, or `database_error` for anything else. The message keeps the SQLite extended error code. A failed reset also switches SQLite's reset mode back off, so a later `VACUUM` on that connection can't wipe the database, and `database.unsafeResetDatabase()` puts the adapter back when the reset fails, instead of leaving the database unusable for the rest of the process. A native reset can fail after it has emptied the file, so after a failed reset the SQLite adapter fails other calls with that error until `unsafeResetDatabase()` is called again and succeeds. Native, so rebuild the app (#61)
- [SQLite] Native (Nitro): when React Native tears a runtime down and NitromelonDB closes its databases (Android's `NitromelonHost` module on `invalidate()`), the native database object now refuses every later call with a `connection was closed (the React Native runtime was torn down)` error. Before, it closed the SQLite handle but kept using it, a use-after-free. The native code also checks for a closed handle wherever it uses one (including `initialize`, `unsafeExecute` with `sqlString` and the schema check), and setting up or resetting a closed database fails with that same error, not a `database_*` code. Native-only, so rebuild the app
- [SQLite] Native (Nitro): a native method missing from the installed app (the JS bundle is newer than the native build, e.g. after an over-the-air JS update) now fails with "the native build has no method X ... Rebuild and reinstall the native app" and `error.code = 'native_method_missing'`. It used to say "database failed to open", which an app could answer by resetting a perfectly good database (follow-up to #287)
- [SQLite] A bad `encryption.passphrase` (not a string, e.g. a number or object returned by a passphrase function) is reported by type only. The error message no longer contains the value

### Performance

### Changes

- Native: the vendored simdjson moves from 5.1.1 to 5.3.0 (#247). Rebuild the native app

### Internal

- Removed `native/shared/DatabaseBridge.cpp`, the old-bridge JSI installer. Its body only compiled on Windows, and the Windows project doesn't build it (Windows installs through Nitro), so nothing used it
- CI: the `ci-check` job compiles `native/shared` and `native/nitro` as C++20 with `-Wall -Wextra -Werror` under both `g++` and `clang++` (`yarn check:native-syntax`), so GCC-only warnings such as the C++20 deprecation of `std::atomic_load(&shared_ptr)` (#290) fail in minutes on ubuntu instead of in the Windows job. It surfaced and fixed three warnings (a `-Wsign-compare` in `Database-sqlite.cpp`, a `-Wreorder` in the `Database` constructor, an unused `rt` in `runBlock`). `scripts/test-native-unit` now builds as C++20 too
