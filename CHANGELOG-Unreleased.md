### Highlights

### BREAKING CHANGES

- [SQLite] Node.js: opening, set-up, migrations, `unsafeResetDatabase`, `batch()` / `unsafeExecute()` with `sqls` and `destroyMatching` now reject with the same `error.code` names as on iOS/Android, instead of better-sqlite3's `SQLITE_*` code, so a Node test matches a device. If you checked `error.code === 'SQLITE_FULL'` (or any `SQLITE_*` value) on these calls, read `error.sqliteCode` instead: it keeps better-sqlite3's code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...). A write that breaks a constraint now has no `error.code`, and one in a set-up or migration is `database_error`. Reads keep their `SQLITE_*` code

### Deprecations

### New features

### Fixes

- [SQLite] Errors from opening the database, migrations and writes now have an `error.code`, like set-up and reset errors already did: `database_full`, `database_busy`, `database_io`, `database_corrupt` or `database_error`. Before, a failed migration (passed to `migrationEvents.onError` and `onSetUpError`), a failed `batch()` / `unsafeExecute()` / `destroyMatching` / Turbo Login, or an SQLite error while opening had only a message, so an app couldn't tell a full disk or a lock (try again) from a damaged file (reset) without parsing it. The message still has SQLite's message and extended error code. A write that breaks a constraint (`UNIQUE constraint failed`, ...) isn't a fault of the database, so it keeps only its message, with no code (in a set-up or migration it's `database_error`); so does an error NitromelonDB raises itself while opening or writing (a malformed sync payload, a database with tables but no schema version). Encryption codes and `native_method_missing` are unchanged. Native, so rebuild the app. See [Setup: Error codes](./Setup.md#error-codes)
- [iOS/Android/Windows] Native record ids (`Nitromelon.getRandomIds()`) now come from the operating system's secure random source (`arc4random_buf` on iOS and Android, `BCryptGenRandom` on Windows). Before, each JS thread seeded a Mersenne Twister with a single 32-bit value, so only about 4 billion id sequences were possible, and two app launches (on any devices) that drew the same seed created the same ids in the same order. Across about 77,000 launches a repeat is more likely than not; across 365,000, about 15 are expected. Since a sync backend is told to update a record whose created id already exists, a repeat could make one device's new record overwrite another's. The id format is unchanged (16 characters from `[0-9a-zA-Z]`), with no modulo bias, and generating a batch is faster. The pre-Nitro iOS and Android code (before 0.30) used the OS source too

### Performance

### Changes

### Internal

- Native unit tests (`yarn test:native-unit`) cover the record id generator: format, no repeats in a million ids, an even spread of characters, and that a failing random source throws
