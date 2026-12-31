### Highlights

### BREAKING CHANGES

- [SQLite] Node.js: opening, set-up, migrations, `unsafeResetDatabase`, `batch()` / `unsafeExecute()` with `sqls` and `destroyMatching` now reject with the same `error.code` names as on iOS/Android, instead of better-sqlite3's `SQLITE_*` code, so a Node test matches a device. If you checked `error.code === 'SQLITE_FULL'` (or any `SQLITE_*` value) on these calls, read `error.sqliteCode` instead: it keeps better-sqlite3's code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...). A write that breaks a constraint now has no `error.code`, and one in a set-up or migration is `database_error`. Reads keep their `SQLITE_*` code (#314, thanks [@nova28](https://github.com/nova28))

### Deprecations

### New features

- [SQLite] `database.vacuum()` shrinks the database file after deletes, and removes the deleted content from it. Until now the file never got smaller, deleted text stayed readable in it, and there was no way to run `VACUUM` (it can't run in a transaction). Call it inside a writer. It resolves once the file on disk is done, including the WAL; if another connection is using the database it rejects with `error.code` `database_busy`, no data is lost, and it can be called again. On iOS, Android and Windows it runs on a background thread, and other database calls wait for it without blocking the JS thread. Also on Node.js and the web; with LokiJS it does nothing, and a custom adapter without `vacuum()` rejects. Native, so rebuild the app: on an older native build it rejects with `native_method_missing`. See [Shrink the database file](https://stasdoskalenko.github.io/NitromelonDB/docs/Advanced/Performance#shrink-the-database-file) (#59, thanks [@nova28](https://github.com/nova28))
- [SQLite] iOS/Android/Windows: errors SQLite reports now have its code on `error.sqliteCode` (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...), as on Node.js, so an app can tell a duplicate id from other failed writes without parsing the message. JavaScript only: no need to rebuild the app. See [Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes)

### Fixes

- [SQLite] Errors from opening the database, migrations and writes now have an `error.code`, like set-up and reset errors already did: `database_full`, `database_busy`, `database_io`, `database_corrupt` or `database_error`. Before, a failed migration (passed to `migrationEvents.onError` and `onSetUpError`), a failed `batch()` / `unsafeExecute()` / `destroyMatching` / Turbo Login, or an SQLite error while opening had only a message, so an app couldn't tell a full disk or a lock (try again) from a damaged file (reset) without parsing it. The message still has SQLite's message and extended error code. A write that breaks a constraint (`UNIQUE constraint failed`, ...) isn't a fault of the database, so it keeps only its message, with no code (in a set-up or migration it's `database_error`); so does an error NitromelonDB raises itself while opening or writing (a malformed sync payload, a database with tables but no schema version). Encryption codes and `native_method_missing` are unchanged. Native, so rebuild the app. See [Setup: Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes) (#314, thanks [@nova28](https://github.com/nova28))
- `record.update()` / `record.prepareUpdate()`: if the updater throws (or is an `async` function, which is rejected), the record is now left exactly as it was: field values, `updated_at`, `_status` and `_changed` are restored, and the record can't be changed outside of a writer. Before, the half-made changes stayed on the cached record although nothing was saved: reads of the record returned them, the next successful update wrote them to disk, and the record stayed editable outside of a writer (including from the rest of a rejected `async` updater, which now throws instead). The original error is rethrown unchanged. The changes are not undone if the updater itself prepared or saved the same record (e.g. called `record.markAsDeleted()`) before it threw, since they may already be on their way to disk (#311, thanks [@nova28](https://github.com/nova28))
- [SQLite] Node.js: opening a database whose path is a folder now rejects with `error.code` `database_error`, as on iOS/Android, and SQLite's code on `error.sqliteCode`. It used to reject with Node's own `EISDIR` error
- [SQLite] Web: SQLite's temporary files (large sorts, index builds) are now kept in memory. They were written to IndexedDB, where most of their content stayed after they were closed, taking up storage. Copies left there by earlier versions are not removed
- [SQLite] iOS/Android/Windows: a memory warning that arrives while the encryption key is being changed (or during a `vacuum()`) no longer blocks the UI thread until that's done. Releasing SQLite's memory is skipped when the database is busy. Native, so rebuild the app

### Performance

### Changes

### Internal
