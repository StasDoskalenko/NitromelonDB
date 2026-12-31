### Highlights

### BREAKING CHANGES

- After `database.batch()` rejects because the changes couldn't be saved, prepared updates and deletes are undone, so they must be prepared again before retrying (`batch()` with the same records fails with "Cannot batch a record that doesn't have a prepared create/update/delete"). Records from `prepareCreate()` stay prepared, as before

### Deprecations

### New features

### Fixes

- If `database.batch()` (or `record.update()`, `markAsDeleted()`, `destroyPermanently()`) rejects because the changes couldn't be saved, the records now go back to their last saved values and can be changed again. Before, if the list had a record that wasn't prepared, or `batch()` was called outside of a writer, the other records stayed stuck until the app was restarted: every later change failed with "Cannot update a record with pending changes". And if the database rejected the write (a full disk, a duplicate id), the values that were never saved stayed in memory, and the next successful update wrote them to disk. A failed sync pull now leaves local records as they were too, including when `conflictResolver` throws
- The "pending changes" errors now say what usually causes them, with a link to the new [Common errors](https://stasdoskalenko.github.io/NitromelonDB/docs/CommonErrors) page (#58)

### Performance

### Changes

### Internal
