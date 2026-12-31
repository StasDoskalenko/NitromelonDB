---
title: Common errors
hide_title: true
description: "What common errors mean and how to fix them: \"Cannot update a record with pending changes\", batching a record that isn't prepared, and changes outside a writer."
---

# Common errors

## Cannot update a record with pending changes {#pending-changes}

Also: `Cannot mark a record with pending changes as deleted` and `Cannot destroy permanently record with pending changes`.

**What it means:** the record was already prepared (with `prepareUpdate()`, `prepareMarkAsDeleted()`, `prepareDestroyPermanently()` or `prepareCreate()`), and that change hasn't been saved with `database.batch()` yet. A record can have only one prepared change at a time.

**It has nothing to do with sync.** "Pending changes" are not changes waiting to be pushed to your server. You can update a record as many times as you like before it's synced, and syncing won't fix this error.

### Prepared, but not passed to `batch()`

```js
// ❌ prepareUpdate() alone saves nothing, and leaves the record prepared
await database.write(async () => {
  post.prepareUpdate(p => {
    p.title = 'New title'
  })
})

// ✅ Pass it to batch() right away...
await database.write(async () => {
  await database.batch(
    post.prepareUpdate(p => {
      p.title = 'New title'
    }),
  )
})

// ✅ ...or, for a single record, use update()
await database.write(async () => {
  await post.update(p => {
    p.title = 'New title'
  })
})
```

Look for less obvious ways to miss `batch()` too: an early `return`, a condition, or an error thrown after some records were already prepared. Do everything that can fail, and everything you need to `await`, first. Then prepare and batch in one go:

```js
// ❌ If fetchTitle() fails, posts prepared before that stay prepared
const prepared = []
for (const post of posts) {
  const title = await fetchTitle(post.id)
  prepared.push(post.prepareUpdate(p => { p.title = title }))
}
await database.batch(prepared)

// ✅
const titles = await Promise.all(posts.map(post => fetchTitle(post.id)))
await database.write(async () => {
  await database.batch(
    posts.map((post, i) => post.prepareUpdate(p => { p.title = titles[i] })),
  )
})
```

### Prepared twice

```js
// ❌ The same record, prepared twice for one batch
await database.batch(
  post.prepareUpdate(p => { p.title = 'New title' }),
  post.prepareUpdate(p => { p.isPinned = true }),
)

// ✅ One change per record
await database.batch(
  post.prepareUpdate(p => {
    p.title = 'New title'
    p.isPinned = true
  }),
)
```

This also happens when a list has the same record more than once, or when you call `update()` on a new record from `prepareCreate()` before it's saved.

### After a `batch()` that failed

If `database.batch()` rejects because the changes couldn't be saved (a record in the list wasn't prepared, it wasn't called in a writer, the disk is full, an id already exists...), prepared updates and deletes are undone: the records have their last saved values, and can be changed again. To retry, **prepare them again**:

```js
const save = () => database.batch(post.prepareUpdate(p => { p.title = 'New title' }))

await database.write(async () => {
  try {
    await save()
  } catch (error) {
    await save() // prepares the update again
  }
})
```

Records from `prepareCreate()` stay prepared, so you can pass the same ones to `batch()` again.

In older versions (0.33.0-beta.4 and earlier), records could stay stuck with this error after a failed `batch()` until the app was restarted, or keep values in memory that were never saved.

**LokiJS:** batches aren't transactional there. If one fails halfway, the records in memory are restored, but the part that was already applied stays in the database. Reload the app after such an error.

## Cannot batch a record that doesn't have a prepared create/update/delete {#not-prepared}

**What it means:** a record in the list passed to `database.batch()` has nothing to save. Common causes:

- The record itself was passed, instead of the result of a `prepare...()` method.
- The same record is in the list twice.
- An update or delete is retried after a failed `batch()` without [preparing it again](#after-a-batch-that-failed).

```js
// ❌ update() saves the post by itself, so there's nothing left to batch
await post.update(p => { p.title = 'New title' })
await database.batch(post, comment.prepareMarkAsDeleted())

// ✅
await database.batch(
  post.prepareUpdate(p => { p.title = 'New title' }),
  comment.prepareMarkAsDeleted(),
)
```

Nothing in the list is saved when this happens.

## ...can only be called from inside of a Writer {#outside-writer}

**What it means:** `create()`, `update()`, `markAsDeleted()`, `destroyPermanently()` or `database.batch()` was called outside a writer. Wrap the work in `database.write()`, or use a `@writer` method:

```js
// ❌
await post.update(p => { p.title = 'New title' })

// ✅
await database.write(async () => {
  await post.update(p => { p.title = 'New title' })
})
```

A missing `await` inside `database.write()` can cause it too: the writer finishes before the rest of the work runs.

**➡️ Learn more:** [Writers, Readers, and batching](./Writers.md)
