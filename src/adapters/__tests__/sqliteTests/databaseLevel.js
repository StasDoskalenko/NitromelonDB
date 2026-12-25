/* eslint-disable jest/no-standalone-expect */
import { toPromise } from '../../../utils/fp/Result'
import { taskQuery } from '../helpers'
import SQLiteAdapter from '../../sqlite/index'
import { appSchema, tableSchema } from '../../../Schema'
import { schemaMigrations, createTable, unsafeExecuteSql } from '../../../Schema/migrations'
import {
  cleanupDb,
  createFileAdapter,
  unopenableDbName,
  execOnConnection,
  fileDbName,
  openFileAdapter,
  testSchema,
} from './helpers'

/**
 * Database-level adapter tests (LocalStorage, ID cache across reopen, closing the connection).
 */
export default (it) => {
  failedSetUpTests(it)

  it('localStorage is cleared by unsafeResetDatabase', async (_adapter, AdapterClass, _extra, platform) => {
    const { adapter } = await createFileAdapter(platform)

    await adapter.setLocal('testKey', 'testValue')
    expect(await adapter.getLocal('testKey')).toBe('testValue')

    await adapter.unsafeResetDatabase()
    expect(await adapter.getLocal('testKey')).toBeNull()
  })

  it("reopening after deletion doesn't resurrect stale cached IDs", async (_adapter, AdapterClass, _extra, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter') return

    const { adapter } = await createFileAdapter(platform)

    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'hello' }]])
    expect(await adapter.find('tasks', 't1')).not.toBeNull()

    await adapter.batch([['destroyPermanently', 'tasks', 't1']])
    expect(await adapter.find('tasks', 't1')).toBeNull()

    const reopenedAdapter = await adapter.testClone()
    expect(await reopenedAdapter.find('tasks', 't1')).toBeNull()
  })

  it('unsafeCloseConnection closes the connection, and a new adapter reopens the file', async (_adapter, AdapterClass, _extra, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter') return

    const { adapter, underlying, dbName } = await createFileAdapter(platform)
    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'kept after close' }]])

    await toPromise((callback) => underlying.unsafeCloseConnection(callback))

    // The closed adapter must not run anything (on Nitro, it must not reach the destroyed handle)
    let error = null
    try {
      await adapter.count(taskQuery())
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()

    // A new adapter on the same file opens a new connection and sees the committed record
    const { adapter: reopened, underlying: reopenedUnderlying } = await openFileAdapter(dbName)
    try {
      expect(await reopened.count(taskQuery())).toBe(1)
      const record = await reopened.find('tasks', 't1')
      expect(record.text1).toBe('kept after close')
    } finally {
      await toPromise((callback) => reopenedUnderlying.unsafeCloseConnection(callback))
    }
  })
}

// #61: a failed set-up or reset used to std::abort() the app on iOS/Android
export function failedSetUpTests(it) {
  // Caps the file at the pages it already has (pragma max_page_count), so creating the tables runs
  // out of room: SQLITE_FULL, as on a full disk
  const schemaThatFills = (fill) => ({
    ...testSchema,
    unsafeSql: (sql) => (fill() ? `pragma max_page_count = 1;\n${sql}` : sql),
  })
  const isNitro = (platform) =>
    platform === 'ios' || platform === 'android' || platform === 'windows'
  const expectCode = (error, platform, code) => {
    // Not toBeInstanceOf(Error): on Node, better-sqlite3's native addon is loaded once per Jest
    // worker and keeps throwing the SqliteError class of the first test file that loaded it, which
    // extends that file's Error, not this one's. This still rejects null and non-errors
    expect(Object.prototype.toString.call(error)).toBe('[object Error]')
    // Native and Node errors carry a code (web doesn't yet)
    if (hasCodes(platform)) {
      expect(error.code).toBe(code)
    }
  }
  const hasCodes = (platform) => isNitro(platform) || platform === 'node'
  const rejection = async (promise) => {
    try {
      await promise
    } catch (e) {
      return e
    }
    return null
  }
  const close = (underlying) => toPromise((callback) => underlying.unsafeCloseConnection(callback))

  it('a set-up that fails rejects with a code, and the file can be set up afterwards', async (_adapter, AdapterClass, _extra, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter') return

    const dbName = fileDbName(platform)
    const setUpErrors = []
    const underlying = new SQLiteAdapter({
      dbName,
      schema: schemaThatFills(() => true),
      onSetUpError: (e) => setUpErrors.push(e),
    })
    let error = null
    try {
      await underlying.initializingPromise
    } catch (e) {
      error = e
    }
    expectCode(error, platform, 'database_full')
    expect(setUpErrors).toEqual([error])
    await toPromise((callback) => underlying.unsafeCloseConnection(callback))

    // Nothing half set up was left behind
    const { adapter, underlying: reopened } = await openFileAdapter(dbName)
    try {
      await adapter.batch([['create', 'tasks', { id: 't1', text1: 'set up' }]])
      expect(await adapter.count(taskQuery())).toBe(1)
    } finally {
      await toPromise((callback) => reopened.unsafeCloseConnection(callback))
      cleanupDb(dbName, platform)
    }
  })

  it('a reset that fails rejects with a code, and the file can be set up afterwards', async (_adapter, AdapterClass, _extra, platform) => {
    // The native reset (VACUUM, then the schema). Node and web reset another way, and keep the
    // freed pages, so the cap doesn't make them fail
    if (AdapterClass.name === 'LokiJSAdapter' || !isNitro(platform)) return

    let fill = false
    const { adapter, underlying, dbName } = await createFileAdapter(platform, {
      schema: schemaThatFills(() => fill),
    })
    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'before reset' }]])

    fill = true
    let error = null
    try {
      await adapter.unsafeResetDatabase()
    } catch (e) {
      error = e
    }
    expectCode(error, platform, 'database_full')
    // This connection keeps max_page_count, so close it
    await toPromise((callback) => underlying.unsafeCloseConnection(callback))

    // The reset got as far as emptying the file (VACUUM), then the schema rolled back: a new
    // adapter sets it up as a new database
    const { adapter: reopened, underlying: reopenedUnderlying } = await openFileAdapter(dbName)
    try {
      expect(await reopened.count(taskQuery())).toBe(0)
      await reopened.batch([['create', 'tasks', { id: 't2', text1: 'after reset' }]])
      expect(await reopened.count(taskQuery())).toBe(1)
    } finally {
      await toPromise((callback) => reopenedUnderlying.unsafeCloseConnection(callback))
      cleanupDb(dbName, platform)
    }
  })

  it('a write that runs out of room rejects with database_full, and keeps the SQLite message', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const { adapter, underlying, dbName } = await createFileAdapter(platform)
    try {
      await adapter.batch([['create', 'tasks', { id: 't1', text1: 'fits' }]])
      // As on a full disk: the file can't grow past the pages it has
      await execOnConnection(underlying, platform, 'pragma max_page_count = 1;')
      const big = 'x'.repeat(2000)
      const creates = Array.from({ length: 50 }, (_, i) => [
        'create',
        'tasks',
        { id: `big${i}`, text1: big },
      ])

      const batchError = await rejection(adapter.batch(creates))
      expectCode(batchError, platform, 'database_full')
      expect(batchError.message).toMatch(/database or disk is full/)

      const executeError = await rejection(
        adapter.unsafeExecute({
          sqls: creates.map((_, i) => [
            'insert into tasks (id, text1) values (?, ?)',
            [`raw${i}`, big],
          ]),
        }),
      )
      expectCode(executeError, platform, 'database_full')

      // Both rolled back
      expect(await adapter.count(taskQuery())).toBe(1)
    } finally {
      await close(underlying)
      cleanupDb(dbName, platform)
    }
  })

  it('a write blocked by another connection rejects with database_busy', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const { adapter, underlying, dbName } = await createFileAdapter(platform)
    const { underlying: holder } = await openFileAdapter(dbName)
    try {
      // Fail at once rather than after the 5 s busy timeout
      await execOnConnection(underlying, platform, 'pragma busy_timeout = 0;')
      await execOnConnection(holder, platform, 'begin exclusive;')

      const error = await rejection(adapter.batch([['create', 'tasks', { id: 't1', text1: 'a' }]]))
      expectCode(error, platform, 'database_busy')
      expect(error.message).toMatch(/database is locked/)

      // Once the lock is gone, the same write goes through
      await execOnConnection(holder, platform, 'rollback;')
      await adapter.batch([['create', 'tasks', { id: 't1', text1: 'a' }]])
      expect(await adapter.count(taskQuery())).toBe(1)
    } finally {
      await close(holder)
      await close(underlying)
      cleanupDb(dbName, platform)
    }
  })

  it('a constraint failure is not a database fault: it keeps its message and has no code', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const { adapter, underlying, dbName } = await createFileAdapter(platform)
    try {
      await adapter.batch([['create', 'tasks', { id: 't1', text1: 'first' }]])
      const error = await rejection(
        adapter.batch([['create', 'tasks', { id: 't1', text1: 'same id' }]]),
      )
      expect(Object.prototype.toString.call(error)).toBe('[object Error]')
      expect(error.message).toMatch(/UNIQUE constraint failed/)
      expect(error.code).toBe(undefined)
      if (platform === 'node') {
        expect(error.sqliteCode).toBe('SQLITE_CONSTRAINT_PRIMARYKEY')
      }
    } finally {
      await close(underlying)
      cleanupDb(dbName, platform)
    }
  })

  it('a migration that fails rejects with a code, and passes the same error to onError and onSetUpError', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const { adapter, underlying, dbName } = await createFileAdapter(platform)
    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'kept' }]])
    await close(underlying)

    const labels = { name: 'labels', columns: [{ name: 'name', type: 'string' }] }
    const schemaV2 = appSchema({
      version: 2,
      tables: [...Object.values(testSchema.tables), tableSchema(labels)],
    })
    const migrationsTo2 = (steps) =>
      schemaMigrations({ migrations: [{ toVersion: 2, steps: [...steps, createTable(labels)] }] })

    const migrationErrors = []
    const setUpErrors = []
    const migrating = new SQLiteAdapter({
      dbName,
      schema: schemaV2,
      // As on a full disk: the new table doesn't fit
      migrations: migrationsTo2([unsafeExecuteSql('pragma max_page_count = 1;')]),
      migrationEvents: { onError: (e) => migrationErrors.push(e) },
      onSetUpError: (e) => setUpErrors.push(e),
    })
    const error = await rejection(migrating.initializingPromise)
    expectCode(error, platform, 'database_full')
    expect(error.message).toMatch(/database or disk is full/)
    expect(migrationErrors).toEqual([error])
    expect(setUpErrors).toEqual([error])
    await close(migrating)

    // Rolled back: the same migration, with room, runs and keeps the data
    const { adapter: migrated, underlying: migratedUnderlying } = await openFileAdapter(dbName, {
      schema: schemaV2,
      migrations: migrationsTo2([]),
    })
    try {
      expect(await migrated.count(taskQuery())).toBe(1)
    } finally {
      await close(migratedUnderlying)
      cleanupDb(dbName, platform)
    }
  })

  it('a migration that breaks a constraint rejects with database_error', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const { adapter, underlying, dbName } = await createFileAdapter(platform)
    await adapter.batch([
      ['create', 'tasks', { id: 't1', text1: 'same' }],
      ['create', 'tasks', { id: 't2', text1: 'same' }],
    ])
    await close(underlying)

    const migrationErrors = []
    const migrating = new SQLiteAdapter({
      dbName,
      schema: appSchema({ version: 2, tables: Object.values(testSchema.tables) }),
      migrations: schemaMigrations({
        migrations: [
          {
            toVersion: 2,
            steps: [unsafeExecuteSql('create unique index tasks_text1 on tasks (text1);')],
          },
        ],
      }),
      migrationEvents: { onError: (e) => migrationErrors.push(e) },
    })
    try {
      const error = await rejection(migrating.initializingPromise)
      // Unlike a write, a migration that can't run is a broken set-up
      expectCode(error, platform, 'database_error')
      expect(error.message).toMatch(/UNIQUE constraint failed/)
      expect(migrationErrors).toEqual([error])
    } finally {
      await close(migrating)
      cleanupDb(dbName, platform)
    }
  })

  it('a database SQLite cannot open rejects with database_error', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const setUpErrors = []
    const { dbName, remove } = unopenableDbName(platform)
    const underlying = new SQLiteAdapter({
      dbName,
      schema: testSchema,
      onSetUpError: (e) => setUpErrors.push(e),
    })
    try {
      const error = await rejection(underlying.initializingPromise)
      expectCode(error, platform, 'database_error')
      expect(error.message).toMatch(/unable to open database file/)
      expect(setUpErrors).toEqual([error])
    } finally {
      await close(underlying)
      remove()
    }
  })

  it('a database in a folder that does not exist rejects with database_error', async (_adapter, AdapterClass, _extra, platform) => {
    if (!hasCodes(platform)) return

    const setUpErrors = []
    const underlying = new SQLiteAdapter({
      dbName: '/nitromelon-no-such-folder/test.db',
      schema: testSchema,
      onSetUpError: (e) => setUpErrors.push(e),
    })
    try {
      const error = await rejection(underlying.initializingPromise)
      expectCode(error, platform, 'database_error')
      if (platform === 'node') {
        expect(error.sqliteCode).toBe('SQLITE_CANTOPEN')
      }
      expect(setUpErrors).toEqual([error])
    } finally {
      await close(underlying)
    }
  })
}
