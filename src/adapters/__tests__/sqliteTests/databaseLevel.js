/* eslint-disable jest/no-standalone-expect */
import { toPromise } from '../../../utils/fp/Result'
import { taskQuery } from '../helpers'
import SQLiteAdapter from '../../sqlite/index'
import { cleanupDb, createFileAdapter, fileDbName, openFileAdapter, testSchema } from './helpers'

/**
 * Database-level adapter tests (LocalStorage, ID cache across reopen, closing the connection).
 */
export default (it) => {
  failedSetUpTests(it)

  it('localStorage is cleared by unsafeResetDatabase', async (
    _adapter,
    AdapterClass,
    _extra,
    platform,
  ) => {
    const { adapter } = await createFileAdapter(platform)

    await adapter.setLocal('testKey', 'testValue')
    expect(await adapter.getLocal('testKey')).toBe('testValue')

    await adapter.unsafeResetDatabase()
    expect(await adapter.getLocal('testKey')).toBeNull()
  })

  it("reopening after deletion doesn't resurrect stale cached IDs", async (
    _adapter,
    AdapterClass,
    _extra,
    platform,
  ) => {
    if (AdapterClass.name === 'LokiJSAdapter') return

    const { adapter } = await createFileAdapter(platform)

    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'hello' }]])
    expect(await adapter.find('tasks', 't1')).not.toBeNull()

    await adapter.batch([['destroyPermanently', 'tasks', 't1']])
    expect(await adapter.find('tasks', 't1')).toBeNull()

    const reopenedAdapter = await adapter.testClone()
    expect(await reopenedAdapter.find('tasks', 't1')).toBeNull()
  })

  it('unsafeCloseConnection closes the connection, and a new adapter reopens the file', async (
    _adapter,
    AdapterClass,
    _extra,
    platform,
  ) => {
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
    // Only native (Nitro) errors carry a code
    if (isNitro(platform)) {
      expect(error.code).toBe(code)
    }
  }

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
}
