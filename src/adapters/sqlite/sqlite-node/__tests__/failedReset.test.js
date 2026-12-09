import { createFileAdapter, cleanupDb } from '../../../__tests__/sqliteTests/helpers'
import { taskQuery, mockTaskRaw } from '../../../__tests__/helpers'
import DatabaseBridge from '../DatabaseBridge'

// #61: the native reset isn't one transaction (VACUUM empties the file, then the schema goes in), so
// a failed one can leave a database without tables. The adapter then fails other calls with the
// reset error, and the next reset sets the database up from scratch.

let dbNames = []

afterEach(() => {
  DatabaseBridge.closeAllConnections()
  dbNames.forEach((dbName) => cleanupDb(dbName, 'node'))
  dbNames = []
})

describe('SQLite adapter: a reset that fails', () => {
  it('fails other calls with the reset error until a reset succeeds', async () => {
    const { adapter, underlying, dbName } = await createFileAdapter('node')
    dbNames.push(dbName)
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1' })]])

    // As the native dispatcher reports SQLITE_FULL during the reset
    const error = new Error('[database_full] Failed to reset database correctly')
    error.code = 'database_full'
    const dispatcher = underlying._dispatcher
    const sentToDispatcher = []
    underlying._dispatcher = {
      call: (methodName, args, callback) => {
        sentToDispatcher.push(methodName)
        if (methodName === 'unsafeResetDatabase' && sentToDispatcher.length === 1) {
          callback({ error })
          return
        }
        dispatcher.call(methodName, args, callback)
      },
    }

    await expect(adapter.unsafeResetDatabase()).rejects.toBe(error)
    await expect(adapter.count(taskQuery())).rejects.toThrow(
      /couldn't be set up, so count\(\) can't run\. \[database_full\]/,
    )

    // Retrying sets the database up from scratch
    await adapter.unsafeResetDatabase()
    expect(sentToDispatcher).toEqual(['unsafeResetDatabase', 'count', 'setUpWithSchema'])
    expect(underlying._setUpError).toBe(null)
    expect(await adapter.count(taskQuery())).toBe(0)
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't2' })]])
    expect(await adapter.count(taskQuery())).toBe(1)
  })
})
