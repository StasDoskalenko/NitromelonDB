### Highlights

### BREAKING CHANGES

### Deprecations

### New features

- `SQLiteAdapter` has a `commitDurability: 'normal' | 'full'` option for how hard each commit is pushed to the storage. `'full'` sets `synchronous = FULL`, and `fullfsync = on` on iOS and macOS (there, a plain `fsync` leaves the data in the drive's cache), so a power loss or OS crash can't undo a write that returned; each write transaction then waits for the storage. `'normal'` sets `synchronous = NORMAL`. Left out, nothing changes: iOS keeps `NORMAL` and Android keeps `FULL`. It's part of the connection's set-up, so it holds after `unsafeResetDatabase()` and after encrypting or decrypting. On iOS, Android, Windows and Node; ignored on the web (always `FULL`, with a warning for `'normal'`). An unknown value throws in production too, and a native build older than the option fails to set up with `native_method_missing` instead of ignoring it. See [Performance](https://stasdoskalenko.github.io/NitromelonDB/docs/Advanced/Performance#commit-durability-opt-in). (#312, thanks [@nova28](https://github.com/nova28))

### Fixes

### Performance

### Changes

### Internal
