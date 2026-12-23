### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- `record.update()` / `record.prepareUpdate()`: if the updater throws (or is an `async` function, which is rejected), the record is now left exactly as it was: field values, `updated_at`, `_status` and `_changed` are restored, and the record can't be changed outside of a writer. Before, the half-made changes stayed on the cached record although nothing was saved: reads of the record returned them, the next successful update wrote them to disk, and the record stayed editable outside of a writer (including from the rest of a rejected `async` updater, which now throws instead). The original error is rethrown unchanged. The changes are not undone if the updater itself prepared or saved the same record (e.g. called `record.markAsDeleted()`) before it threw, since they may already be on their way to disk

### Performance

### Changes

### Internal
