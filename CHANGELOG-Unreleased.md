### Highlights

### BREAKING CHANGES

- [SQLite] Node.js: opening, set-up, migrations, `unsafeResetDatabase`, `batch()` / `unsafeExecute()` with `sqls` and `destroyMatching` now reject with the same `error.code` names as on iOS/Android, instead of better-sqlite3's `SQLITE_*` code, so a Node test matches a device. If you checked `error.code === 'SQLITE_FULL'` (or any `SQLITE_*` value) on these calls, read `error.sqliteCode` instead: it keeps better-sqlite3's code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...). A write that breaks a constraint now has no `error.code`, and one in a set-up or migration is `database_error`. Reads keep their `SQLITE_*` code (#314, thanks [@nova28](https://github.com/nova28))

### Deprecations

### New features

### Fixes

- [SQLite] Errors from opening the database, migrations and writes now have an `error.code`, like set-up and reset errors already did: `database_full`, `database_busy`, `database_io`, `database_corrupt` or `database_error`. Before, a failed migration (passed to `migrationEvents.onError` and `onSetUpError`), a failed `batch()` / `unsafeExecute()` / `destroyMatching` / Turbo Login, or an SQLite error while opening had only a message, so an app couldn't tell a full disk or a lock (try again) from a damaged file (reset) without parsing it. The message still has SQLite's message and extended error code. A write that breaks a constraint (`UNIQUE constraint failed`, ...) isn't a fault of the database, so it keeps only its message, with no code (in a set-up or migration it's `database_error`); so does an error NitromelonDB raises itself while opening or writing (a malformed sync payload, a database with tables but no schema version). Encryption codes and `native_method_missing` are unchanged. Native, so rebuild the app. See [Setup: Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes) (#314, thanks [@nova28](https://github.com/nova28))

### Performance

### Changes

### Internal
