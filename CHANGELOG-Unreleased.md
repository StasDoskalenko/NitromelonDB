### Highlights

### BREAKING CHANGES

### Deprecations

### New features

- `SQLiteAdapter` has a `commitDurability: 'normal' | 'full'` option for how hard each commit is pushed to the storage. `'full'` sets `synchronous = FULL`, and `fullfsync = on` on iOS and macOS (there, a plain `fsync` leaves the data in the drive's cache), so a power loss or OS crash can't undo a write that returned; each write transaction then waits for the storage. `'normal'` sets `synchronous = NORMAL`. Left out, nothing changes: iOS keeps `NORMAL` and Android keeps `FULL`. It's part of the connection's set-up, so it holds after `unsafeResetDatabase()` and after encrypting or decrypting. On iOS, Android, Windows and Node; ignored on the web (always `FULL`, with a warning for `'normal'`). An unknown value throws in production too, and a native build older than the option fails to set up with `native_method_missing` instead of ignoring it. See [Performance](https://stasdoskalenko.github.io/NitromelonDB/docs/Advanced/Performance#commit-durability-opt-in).

### Fixes

- [iOS/Android/Windows] Native record ids (`Nitromelon.getRandomIds()`) now come from the operating system's secure random source (`arc4random_buf` on iOS and Android, `BCryptGenRandom` on Windows). Before, each JS thread seeded a Mersenne Twister with a single 32-bit value, so only about 4 billion id sequences were possible, and two app launches (on any devices) that drew the same seed created the same ids in the same order. Across about 77,000 launches a repeat is more likely than not; across 365,000, about 15 are expected. Since a sync backend is told to update a record whose created id already exists, a repeat could make one device's new record overwrite another's. The id format is unchanged (16 characters from `[0-9a-zA-Z]`), with no modulo bias, and generating a batch is faster. The pre-Nitro iOS and Android code (before 0.30) used the OS source too

### Performance

### Changes

### Internal

- Native unit tests (`yarn test:native-unit`) cover the record id generator: format, no repeats in a million ids, an even spread of characters, and that a failing random source throws
