/* eslint-disable jest/no-standalone-expect */
import * as Q from '../../../QueryDescription'
import { taskQuery, mockTaskRaw } from '../helpers'
import { createFileAdapter, openFileAdapter, cleanupDb } from './helpers'

/**
 * SQLiteAdapter's commitDurability: the connection's `synchronous` and `fullfsync` pragmas, from
 * the first write on, through unsafeResetDatabase and on every connection opened with the option.
 * Re-keying and decrypting are tested on Node (sqlite-node/__tests__/commitDurability.test.js) and
 * by the native code's design (Database::connectionSql_): the default builds tested here can't
 * encrypt.
 */

// SQLite's `pragma synchronous` values
const NORMAL = 1
const FULL = 2

async function readPragmas(adapter) {
  const [row] = await adapter.unsafeQueryRaw(
    taskQuery(
      Q.unsafeSqlQuery(
        'select (select synchronous from pragma_synchronous) as synchronous, (select fullfsync from pragma_fullfsync) as fullfsync, (select journal_mode from pragma_journal_mode) as journalMode',
      ),
    ),
  )
  return row
}

// Apple platforms flush the drive's cache only with F_FULLFSYNC
const isApple = (platform) =>
  platform === 'ios' ||
  // eslint-disable-next-line no-undef
  (platform === 'node' && typeof process !== 'undefined' && process.platform === 'darwin')

// Unset: what each platform did before the option existed
const defaultSynchronous = (platform) => {
  if (platform === 'ios') return NORMAL // Apple's SQLite: NORMAL in WAL mode
  if (platform === 'android') return FULL // set by NitromelonDB
  if (platform === 'node') return FULL // better-sqlite3, rollback journal
  return undefined // not checked
}

export default (it) => {
  it('commitDurability: unset keeps the platform default', async (_a, AdapterClass, _e, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter' || platform === 'web') return

    const { adapter, dbName } = await createFileAdapter(platform)
    try {
      const pragmas = await readPragmas(adapter)
      const expected = defaultSynchronous(platform)
      if (expected !== undefined) {
        expect(pragmas.synchronous).toBe(expected)
      }
      expect(pragmas.fullfsync).toBe(0)
    } finally {
      cleanupDb(dbName, platform)
    }
  })

  it('commitDurability: full and normal hold after set-up, a reset and reopening', async (_a, AdapterClass, _e, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter' || platform === 'web') return

    for (const [commitDurability, synchronous, fullfsync] of [
      ['full', FULL, isApple(platform) ? 1 : 0],
      ['normal', NORMAL, 0],
    ]) {
      const expected = { synchronous, fullfsync }
      // eslint-disable-next-line no-await-in-loop
      const { adapter, underlying, dbName } = await createFileAdapter(platform, {
        commitDurability,
      })
      try {
        // After set-up (setUpWithSchema), before and after a write
        const afterSetUp = await readPragmas(adapter)
        expect(afterSetUp).toMatchObject(expected)
        await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1' })]])
        expect(await readPragmas(adapter)).toEqual(afterSetUp)

        // unsafeResetDatabase wipes the file on the same connection
        await adapter.unsafeResetDatabase()
        await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't2' })]])
        expect(await readPragmas(adapter)).toEqual(afterSetUp)

        // Another adapter on the file, with the option: an existing database (initialize)
        const reopened = await openFileAdapter(dbName, { commitDurability })
        expect(await readPragmas(reopened.adapter)).toEqual(afterSetUp)

        // It's a property of the connection, not the file: without the option, the default
        const plain = await openFileAdapter(dbName)
        const plainPragmas = await readPragmas(plain.adapter)
        expect(plainPragmas.fullfsync).toBe(0)
        if (defaultSynchronous(platform) !== undefined) {
          expect(plainPragmas.synchronous).toBe(defaultSynchronous(platform))
        }

        await new Promise((resolve) => reopened.underlying.unsafeCloseConnection(resolve))
        await new Promise((resolve) => plain.underlying.unsafeCloseConnection(resolve))
        await new Promise((resolve) => underlying.unsafeCloseConnection(resolve))
      } finally {
        cleanupDb(dbName, platform)
      }
    }
  })

  it('commitDurability: rejects an unknown value, in production too', async (_a, AdapterClass, _e, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter') return

    let error = null
    try {
      await createFileAdapter(platform, { commitDurability: 'FULL' })
    } catch (e) {
      error = e
    }
    expect(error && error.message).toContain("commitDurability must be 'normal' or 'full'")
  })
}
