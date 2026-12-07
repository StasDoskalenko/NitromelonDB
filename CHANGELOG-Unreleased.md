### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [SQLite] Native (Nitro): a native method missing from the installed app (the JS bundle is newer than the native build, e.g. after an over-the-air JS update) now fails with "the native build has no method X ... Rebuild and reinstall the native app" and `error.code = 'native_method_missing'`. It used to say "database failed to open", which an app could answer by resetting a perfectly good database (follow-up to #287)
- [SQLite] A bad `encryption.passphrase` (not a string, e.g. a number or object returned by a passphrase function) is reported by type only. The error message no longer contains the value

### Performance

### Changes

- Native: the vendored simdjson moves from 5.1.1 to 5.3.0 (#247). Rebuild the native app

### Internal

- CI: the `ci-check` job compiles `native/shared` and `native/nitro` as C++20 with `-Wall -Wextra -Werror` under both `g++` and `clang++` (`yarn check:native-syntax`), so GCC-only warnings such as the C++20 deprecation of `std::atomic_load(&shared_ptr)` (#290) fail in minutes on ubuntu instead of in the Windows job. It surfaced and fixed three warnings (a `-Wsign-compare` in `Database-sqlite.cpp`, a `-Wreorder` in the `Database` constructor, an unused `rt` in `runBlock`). `scripts/test-native-unit` now builds as C++20 too
