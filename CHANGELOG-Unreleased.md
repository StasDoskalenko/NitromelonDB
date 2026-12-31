### Highlights

### BREAKING CHANGES

- [SQLite] Node.js: opening, set-up, migrations, `unsafeResetDatabase`, `batch()` / `unsafeExecute()` with `sqls` and `destroyMatching` now reject with the same `error.code` names as on iOS/Android, instead of better-sqlite3's `SQLITE_*` code, so a Node test matches a device. If you checked `error.code === 'SQLITE_FULL'` (or any `SQLITE_*` value) on these calls, read `error.sqliteCode` instead: it keeps better-sqlite3's code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...). A write that breaks a constraint now has no `error.code`, and one in a set-up or migration is `database_error`. Reads keep their `SQLITE_*` code (#314, thanks [@nova28](https://github.com/nova28))
- After `database.batch()` rejects because the changes couldn't be saved, prepared updates and deletes are undone, so they must be prepared again before retrying (`batch()` with the same records fails with "Cannot batch a record that doesn't have a prepared create/update/delete"). Records from `prepareCreate()` stay prepared, as before

### Deprecations

### New features

- [SQLite] iOS/Android/Windows: errors SQLite reports now have its code on `error.sqliteCode` (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, `SQLITE_CONSTRAINT_PRIMARYKEY`, ...), as on Node.js, so an app can tell a duplicate id from other failed writes without parsing the message. JavaScript only: no need to rebuild the app. See [Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes)

### Fixes

- [SQLite] Errors from opening the database, migrations and writes now have an `error.code`, like set-up and reset errors already did: `database_full`, `database_busy`, `database_io`, `database_corrupt` or `database_error`. Before, a failed migration (passed to `migrationEvents.onError` and `onSetUpError`), a failed `batch()` / `unsafeExecute()` / `destroyMatching` / Turbo Login, or an SQLite error while opening had only a message, so an app couldn't tell a full disk or a lock (try again) from a damaged file (reset) without parsing it. The message still has SQLite's message and extended error code. A write that breaks a constraint (`UNIQUE constraint failed`, ...) isn't a fault of the database, so it keeps only its message, with no code (in a set-up or migration it's `database_error`); so does an error NitromelonDB raises itself while opening or writing (a malformed sync payload, a database with tables but no schema version). Encryption codes and `native_method_missing` are unchanged. Native, so rebuild the app. See [Setup: Error codes](https://stasdoskalenko.github.io/NitromelonDB/docs/Setup#error-codes) (#314, thanks [@nova28](https://github.com/nova28))
- `record.update()` / `record.prepareUpdate()`: if the updater throws (or is an `async` function, which is rejected), the record is now left exactly as it was: field values, `updated_at`, `_status` and `_changed` are restored, and the record can't be changed outside of a writer. Before, the half-made changes stayed on the cached record although nothing was saved: reads of the record returned them, the next successful update wrote them to disk, and the record stayed editable outside of a writer (including from the rest of a rejected `async` updater, which now throws instead). The original error is rethrown unchanged. The changes are not undone if the updater itself prepared or saved the same record (e.g. called `record.markAsDeleted()`) before it threw, since they may already be on their way to disk (#311, thanks [@nova28](https://github.com/nova28))
- [SQLite] Node.js: opening a database whose path is a folder now rejects with `error.code` `database_error`, as on iOS/Android, and SQLite's code on `error.sqliteCode`. It used to reject with Node's own `EISDIR` error
- If `database.batch()` (or `record.update()`, `markAsDeleted()`, `destroyPermanently()`) rejects because the changes couldn't be saved, the records now go back to their last saved values and can be changed again. Before, if the list had a record that wasn't prepared, or `batch()` was called outside of a writer, the other records stayed stuck until the app was restarted: every later change failed with "Cannot update a record with pending changes". And if the database rejected the write (a full disk, a duplicate id), the values that were never saved stayed in memory, and the next successful update wrote them to disk. A failed sync pull now leaves local records as they were too, including when `conflictResolver` throws
- The "pending changes" errors now say what usually causes them, with a link to the new [Common errors](https://stasdoskalenko.github.io/NitromelonDB/docs/CommonErrors) page (#58)

### Performance

### Changes

### Internal
