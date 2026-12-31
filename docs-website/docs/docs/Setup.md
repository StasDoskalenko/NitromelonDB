---
title: 'Setup'
hide_title: true
description: "Create the adapter and the Database for React Native, Node.js, Electron and the web, and initialize the database."
---

# Set up your app for WatermelonDB

Make sure you [installed Watermelon](./Installation.mdx) before proceeding. Coming from `@nozbe/watermelondb`? See [Migrating from WatermelonDB](./Migrating.md).

:::tip With a coding agent
The [`nitromelondb-install`](./AgentSkills.md) agent skill does this page for you, with the recommended options: `npx skills add StasDoskalenko/NitromelonDB --skill nitromelondb-install`, then ask your agent to add NitromelonDB to the app.
:::

## Common

Create `model/schema.js` in your project. You'll need it for [the next step](./Schema.md).

```js
import { appSchema, tableSchema } from 'nitromelondb'

export default appSchema({
  version: 1,
  tables: [
    // We'll add tableSchemas here later
  ]
})
```

Similarly, create `model/migrations.js`. ([More information about migrations](./Advanced/Migrations.md)):

```js
import { schemaMigrations } from 'nitromelondb/Schema/migrations'

export default schemaMigrations({
  migrations: [
    // We'll add migration definitions here later
  ],
})
```

## React Native and Node.js (SQLite)

Now, in your `index.native.js` (React Native) or `index.js` (Node.js):

```js
import { Database } from 'nitromelondb'
import SQLiteAdapter from 'nitromelondb/adapters/sqlite'
import { databaseSeed } from 'nitromelondb/Database/seed'

import schema from './model/schema'
import migrations from './model/migrations'
// import Post from './model/Post' // ⬅️ You'll import your Models here

// First, create the adapter to the underlying database:
const adapter = new SQLiteAdapter({
  schema,
  // (You might want to comment it out for development purposes -- see Migrations documentation)
  migrations,
  // (optional database name or file system path)
  // dbName: 'myapp',
  // Recommended for new apps: faster number comparisons and sorting. Adding it to an existing app?
  // Check its raw SQL first -- see Performance
  storeWholeNumbersAsIntegers: true,
  // (optional) 'full' so that a power loss can't undo a write that returned, at a cost per write
  // transaction; 'normal' for faster writes. Left out: the platform's default -- see Performance
  // commitDurability: 'full',
  // (optional) open an encrypted database. Needs the encryption build (on Node,
  // better-sqlite3-multiple-ciphers) -- see
  // Advanced: Encryption
  // encryption: { passphrase: () => readPassphraseFromKeychain() },
  // (optional, but you should implement this method)
  onSetUpError: error => {
    // Database failed to load -- offer the user to reload the app or log out.
    // To start over, call database.unsafeResetDatabase() (see Migrations: "Database reseting and other edge cases")
  }
})

// Then, make a Watermelon database from it!
const database = new Database({
  adapter,
  modelClasses: [
    // Post, // ⬅️ You'll add Models to Watermelon here
  ],
  // Throws if you call a writer from another writer without callWriter() (instead of deadlocking)
  // experimentalDetectNestedWriters: __DEV__,
  // (optional) seed initial/demo data -- see "Database initialization" below
  // seed: databaseSeed({
  //   steps: [
  //     {
  //       schemaVersion: 1,
  //       run: async (database) => {
  //         await database.batch(database.get(Post).prepareCreate(post => { post.title = 'Hello' }))
  //       },
  //     },
  //   ],
  // }),
})
```

`storeWholeNumbersAsIntegers` stores whole numbers as SQLite `INTEGER` instead of `REAL`, which SQLite compares and sorts faster. Queries built with `Q`, models and sync work the same either way, but raw SQL can see the difference (for example, `/` divides integers as integers). For an existing app, follow [Performance](./Advanced/Performance.md) to check its raw SQL before turning it on; data already stored converts in the background.

`commitDurability` chooses how hard each commit is pushed to the storage. Left out, each platform keeps what it did before (iOS can lose the last writes on a power loss or OS crash, Android waits for the storage on every commit). See [Commit durability](./Advanced/Performance.md#commit-durability-opt-in) for the trade-off.

To encrypt the database, see [Encryption](./Encryption/Intro.md): it's an opt-in build (one line in your app's `package.json`), then the `encryption` option above. On Node.js and Electron, install `better-sqlite3-multiple-ciphers` instead (see [Encryption](./Encryption/Setup.md#nodejs-and-electron)).

### Error codes

When opening, setting up, migrating, resetting or writing to the database fails because of SQLite, the error (passed to `onSetUpError` and `migrationEvents.onError`, or thrown from a write) has an `error.code`, on iOS, Android, Windows and Node.js:

| `error.code`       | SQLite error                      | What it usually means                                             |
| ------------------ | --------------------------------- | ----------------------------------------------------------------- |
| `database_full`    | `SQLITE_FULL`                     | The disk is full. Free space, then try again                      |
| `database_busy`    | `SQLITE_BUSY`                     | Another connection holds a lock. Try again later                  |
| `database_io`      | `SQLITE_IOERR`                    | The OS couldn't read or write the file                            |
| `database_corrupt` | `SQLITE_CORRUPT`, `SQLITE_NOTADB` | The file is damaged. `database.unsafeResetDatabase()` starts over |
| `database_error`   | any other                         | Anything else, for example SQL a migration can't run              |

SQLite's own code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, ...) is on `error.sqliteCode`, and the message keeps SQLite's message. A write that breaks a constraint is not a fault of the database, so it has no `error.code`, only `error.sqliteCode` (`SQLITE_CONSTRAINT_PRIMARYKEY` for an id that already exists, `SQLITE_CONSTRAINT_UNIQUE`, ...); in a set-up or migration, a constraint failure is `database_error`. An error NitromelonDB raises itself while opening or writing (a malformed sync payload, a database with tables but no schema version) also keeps only its message. Encryption errors keep their own codes (see [Encryption: Troubleshooting](./Encryption/Troubleshooting.md)). Reads (queries, `find`, `count`) don't get an `error.code` from this table yet: on iOS, Android and Windows they only have `error.sqliteCode`, and on Node.js SQLite's code is on `error.code` instead. The web adapter has neither.

## Database initialization

`new Database(...)` returns immediately -- schema setup/migrations (and `seed`, if configured)
finish asynchronously in the background. You don't need to wait for them: every `write()` /
`read()` / `batch()` call, and every direct read (`collection.find()`, `query().fetch()`,
`query().fetchCount()`, `observe*()` / `experimentalSubscribe*()`, etc.) issued on the `database`
or any `Collection` it returns is automatically queued until the database is actually ready, then
runs in the order it was issued. This is what makes the common "just import a `database.js` module
and use it" pattern from older Watermelon apps safe: nothing you do with `database` before it's
ready is lost or run out of order, it just waits its turn.

In development, an access that has to wait logs a warning once per `Database` instance. That's not
an error -- your code still works correctly -- but it usually means something (a module-level
singleton, a reader/writer that fires as soon as the app starts) is touching the database earlier
than intended, which is worth knowing about even when it happens to be harmless.

If you'd rather gate your own UI on readiness explicitly -- e.g. show a splash screen until the
database is usable, instead of letting reads/writes queue silently underneath a screen that
renders as if nothing were pending -- use `database.isReady` / `database.readyPromise`, or, in a
React component, the `useDatabaseReady(database)` hook (`nitromelondb/hooks` or
`nitromelondb/react`):

```jsx
import { useDatabaseReady } from 'nitromelondb/hooks'

function App({ database }) {
  const ready = useDatabaseReady(database)
  if (!ready) {
    return <LoadingScreen />
  }
  return <Main database={database} />
}
```

`readyPromise` resolves (and `isReady` becomes `true`) once schema setup/migrations and any
pending `seed` steps have settled. This is optional: as covered above, it's always safe to render
immediately and let queuing do its job -- these exist for when you want a different UX than that.

The `seed` option shown above (built with `databaseSeed()`) populates the database as part of
setup instead of a "seed on first render" pattern in your UI layer -- great for demos, local dev,
and E2E test fixtures, with some real caveats for production use on a database that might already
have data. See [Database seeding](./Advanced/Seeding.md) for the full picture.

## Electron (SQLite)
Electron requires a little extra set up since we have to use IPC between our renderer and main processes to execute queries and return the response. However, if you'd like to use LokiJS instead of SQLite you can skip this section and go to the Web section below.

Let's set things up on the renderer side first.

```js
import RemoteAdapter from 'nitromelondb/adapters/remote'
import { Database } from 'nitromelondb'
import schema from './model/schema'
import migrations from './model/migrations'

const electronAPI = window.electronAPI

const adapter = new RemoteAdapter({
  schema,
  migrations,
  handler: (op, args, callback) => {
    electronAPI.handleAdapter({op, args}).then((res) => callback(res[0]))
  }
})

const database = new Database({
  adapter,
  modelClasses: [
    // Post, // ⬅️ You'll add Models to Watermelon here
  ],
})

export default database
```
Whenever Watermelon needs to interact with the database, it will do so through the remote adapter which in turn sends queries to sqlite over the Electron IPC bridge via the handler callback. 

Now that our renderer is all set, let's set up the other side in `main.js`:
```js
import SQLiteAdapter from "nitromelondb/adapters/sqlite";
import schema from './model/schema'; 
import migrations from './model/migrations';

mainWindow.webContents.on('did-finish-load', () => {
  const adapter = new SQLiteAdapter({
    schema,
    migrations
  })

  async function handleAdapter(_, dispatch) {
    return new Promise((res) => {
      const { op, args } = dispatch;
      adapter[op](...args, (...resp) => res(resp))
    })
  }
  
  ipcMain.removeHandler('db:handle')
  ipcMain.handle('db:handle', handleAdapter)
})
```

Above, we've set up the adapter that will actually interact with our SQLite database. When the renderer sends the `db:handle` event, the handleAdapter callback function will be invoked with the required arguments. It will then return a promise with the data the renderer wants.

Note that we're re-instantiating the adapter inside a `'did-finish-load'` event handler. This ensures the cache maintained in the renderer and main is kept consistent during reloads (manually or due to HMR).

We still need to expose this event to our renderer so in `preload.js` we'll add the following:
```js
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electronAPI', {
  handleAdapter: (...args) => ipcRenderer.invoke('db:handle', ...args)
})
```

## Web (LokiJS)

This set up is suitable for web apps. 

```js
import LokiJSAdapter from 'nitromelondb/adapters/lokijs'

const adapter = new LokiJSAdapter({
  schema,
  // (You might want to comment out migrations for development purposes -- see Migrations documentation)
  migrations,
  useWebWorker: false,
  useIncrementalIndexedDB: true,
  // dbName: 'myapp', // optional db name

  // --- Optional, but recommended event handlers:

  onQuotaExceededError: (error) => {
    // Browser ran out of disk space -- offer the user to reload the app or log out
  },
  onSetUpError: (error) => {
    // Database failed to load -- offer the user to reload the app or log out
  },
  extraIncrementalIDBOptions: {
    onDidOverwrite: () => {
      // Called when this adapter is forced to overwrite contents of IndexedDB.
      // This happens if there's another open tab of the same app that's making changes.
      // Try to synchronize the app now, and if user is offline, alert them that if they close this
      // tab, some data may be lost
    },
    onversionchange: () => {
      // database was deleted in another browser tab (user logged out), so we must make sure we delete
      // it in this tab as well - usually best to just refresh the page
      if (checkIfUserIsLoggedIn()) {
        window.location.reload()
      }
    },
  }
})

// The rest is the same!
```

* * *

## Next steps

➡️ After Watermelon is installed, [**define your app's schema**](./Schema.md)
