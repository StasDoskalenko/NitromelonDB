### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [iOS/Android/Windows] Native record ids (`Nitromelon.getRandomIds()`) now come from the operating system's secure random source (`arc4random_buf` on iOS and Android, `BCryptGenRandom` on Windows). Before, each JS thread seeded a Mersenne Twister with a single 32-bit value, so only about 4 billion id sequences were possible, and two app launches (on any devices) that drew the same seed created the same ids in the same order. Across about 77,000 launches a repeat is more likely than not; across 365,000, about 15 are expected. Since a sync backend is told to update a record whose created id already exists, a repeat could make one device's new record overwrite another's. The id format is unchanged (16 characters from `[0-9a-zA-Z]`), with no modulo bias, and generating a batch is faster. The pre-Nitro iOS and Android code (before 0.30) used the OS source too
- `record.update()` / `record.prepareUpdate()`: if the updater throws (or is an `async` function, which is rejected), the record is now left exactly as it was: field values, `updated_at`, `_status` and `_changed` are restored, and the record can't be changed outside of a writer. Before, the half-made changes stayed on the cached record although nothing was saved: reads of the record returned them, the next successful update wrote them to disk, and the record stayed editable outside of a writer (including from the rest of a rejected `async` updater, which now throws instead). The original error is rethrown unchanged. The changes are not undone if the updater itself prepared or saved the same record (e.g. called `record.markAsDeleted()`) before it threw, since they may already be on their way to disk

### Performance

### Changes

### Internal

- Native unit tests (`yarn test:native-unit`) cover the record id generator: format, no repeats in a million ids, an even spread of characters, and that a failing random source throws
