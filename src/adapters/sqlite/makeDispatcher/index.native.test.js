const mockNativeDatabase = () => ({
  onMemoryWarning: jest.fn(),
  count: jest.fn(() => 3),
  unsafeClose: jest.fn(),
})

let mockDb
jest.mock('../../../nitro/index', () => ({
  nitromelon: {
    createAdapter: jest.fn(() => {
      mockDb = mockNativeDatabase()
      return mockDb
    }),
  },
}))

import { makeDispatcher, withErrorCode } from './index.native'

const options = {
  usesExclusiveLocking: false,
  storeWholeNumbersAsIntegers: false,
  experimentalUnsafeNativeReuse: false,
}

describe('Nitro dispatcher', () => {
  it('closes the native connection on unsafeCloseConnection', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    const closed = jest.fn()
    dispatcher.call('unsafeCloseConnection', [], closed)
    expect(mockDb.unsafeClose).toHaveBeenCalledTimes(1)
    expect(closed).toHaveBeenCalledWith({ value: undefined })
  })

  it('does nothing when closed again, and fails other calls once closed', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    const counted = jest.fn()
    dispatcher.call('count', ['select count(*) as count from tasks', []], counted)
    expect(counted).toHaveBeenCalledWith({ value: 3 })

    dispatcher.call('unsafeCloseConnection', [], jest.fn())
    const closedAgain = jest.fn()
    dispatcher.call('unsafeCloseConnection', [], closedAgain)
    expect(closedAgain).toHaveBeenCalledWith({ value: undefined })
    expect(mockDb.unsafeClose).toHaveBeenCalledTimes(1)

    const countedAfterClose = jest.fn()
    dispatcher.call('count', ['select count(*) as count from tasks', []], countedAfterClose)
    expect(mockDb.count).toHaveBeenCalledTimes(1)
    expect(countedAfterClose.mock.calls[0][0].error.message).toContain(
      'the connection was closed with unsafeCloseConnection()',
    )
  })

  it('stays open if the native close throws', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    mockDb.unsafeClose.mockImplementation(() => {
      throw new Error('close failed')
    })
    const closed = jest.fn()
    dispatcher.call('unsafeCloseConnection', [], closed)
    expect(closed.mock.calls[0][0].error.message).toBe('close failed')

    const counted = jest.fn()
    dispatcher.call('count', ['select count(*) as count from tasks', []], counted)
    expect(counted).toHaveBeenCalledWith({ value: 3 })
  })

  it('reports a native method the app lacks as a stale native build, not a failed open', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    const callback = jest.fn()
    dispatcher.call('someFutureMethod', [], callback)
    const { error } = callback.mock.calls[0][0]
    expect(error.code).toBe('native_method_missing')
    expect(error.message).toContain('the native build has no method someFutureMethod')
    expect(error.message).toContain('Rebuild')
    expect(error.message).not.toContain('failed to open')
  })

  it('calls setCommitDurability when the native build has it, and not otherwise', () => {
    const nitro = require('../../../nitro/index').nitromelon
    const setCommitDurability = jest.fn()
    nitro.createAdapter.mockImplementationOnce(() => {
      mockDb = { ...mockNativeDatabase(), setCommitDurability }
      return mockDb
    })
    const dispatcher = makeDispatcher('nitro', 1, 'test', {
      ...options,
      commitDurability: 'normal',
    })
    expect(setCommitDurability).toHaveBeenCalledWith('normal')
    const counted = jest.fn()
    dispatcher.call('count', ['select count(*) as count from tasks', []], counted)
    expect(counted).toHaveBeenCalledWith({ value: 3 })

    // Unset: the platform's default, and no call (works on older native builds)
    nitro.createAdapter.mockImplementationOnce(() => {
      mockDb = { ...mockNativeDatabase(), setCommitDurability }
      return mockDb
    })
    makeDispatcher('nitro', 1, 'test', options)
    expect(setCommitDurability).toHaveBeenCalledTimes(1)
  })

  it('fails set-up, not silently, when the native build is older than commitDurability', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', { ...options, commitDurability: 'full' })
    const initialized = jest.fn()
    dispatcher.call('initialize', ['test', 1], initialized)
    const { error } = initialized.mock.calls[0][0]
    expect(error.code).toBe('native_method_missing')
    expect(error.message).toContain('commitDurability')
    expect(error.message).toContain('setCommitDurability')

    // Closing still works
    const closed = jest.fn()
    dispatcher.call('unsafeCloseConnection', [], closed)
    expect(closed).toHaveBeenCalledWith({ value: undefined })
  })
})

describe('withErrorCode', () => {
  it.each(['database_full', 'database_busy', 'database_io', 'database_corrupt', 'database_error'])(
    'puts a %s set-up error code on error.code',
    (code) => {
      // What Nitro passes on from HybridNitromelonDatabase::setUpWithSchema
      const error = new Error(
        `HybridNitromelonDatabase.setUpWithSchema(...): [${code}] Failed to set up the database correctly - Failed to execute statements - sqlite error 13 (database or disk is full)`,
      )
      expect(withErrorCode(error)).toBe(error)
      expect(error.code).toBe(code)
    },
  )

  it('still reads encryption codes, and leaves other errors alone', () => {
    const encryption = withErrorCode(new Error('[encryption_key_invalid] wrong key'))
    expect(encryption.code).toBe('encryption_key_invalid')
    expect(encryption).not.toHaveProperty('sqliteCode')
    const other = withErrorCode(new Error('[something_else] no such table: tasks'))
    expect(other.code).toBe(undefined)
    expect(other).not.toHaveProperty('sqliteCode')
  })

  it.each([
    // Database::sqliteErrorMessage
    [
      '[database_io] Failed to write to the database - Failed to execute db update - sqlite error 778 (disk I/O error)',
      'SQLITE_IOERR_WRITE',
    ],
    // SqliteDb's constructor, Database::executeMultiple: the code comes last
    [
      '[database_error] Failed to open the database - Error while trying to open database - unable to open database file - sqlite error 14',
      'SQLITE_CANTOPEN',
    ],
    // A read: no error.code
    ['Failed to prepare query statement - sqlite error 1 (no such table: nope)', 'SQLITE_ERROR'],
  ])("puts SQLite's code on error.sqliteCode: %s", (message, sqliteCode) => {
    const error = withErrorCode(new Error(message))
    expect(error.sqliteCode).toBe(sqliteCode)
    expect(error.message).toBe(message)
  })

  it('sets error.code when a native set-up call throws', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    mockDb.setUpWithSchema = jest.fn(() => {
      throw new Error(
        '[database_busy] Failed to set up the database correctly - database is locked',
      )
    })
    const setUp = jest.fn()
    dispatcher.call('setUpWithSchema', ['test', 'create table x (id);', 1], setUp)
    expect(setUp.mock.calls[0][0].error.code).toBe('database_busy')
  })

  it.each([
    ['batchJSI', 'batch', [[]]],
    ['batchJSON', 'batch', [[]]],
    ['setUpWithMigrations', 'setUpWithMigrations', ['test', 'create table x (id);', 1, 2]],
    ['initialize', 'initialize', ['test', 1]],
    ['unsafeExecuteMultiple', 'unsafeExecuteMultiple', ['delete from x;']],
  ])('sets error.code when native %s throws', (nativeMethod, method, args) => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    const message =
      '[database_full] Failed to write to the database - Failed to execute db update - sqlite error 13 (database or disk is full)'
    mockDb[nativeMethod] = jest.fn(() => {
      throw new Error(message)
    })
    const errorListener = jest.fn()
    dispatcher._unsafeErrorListener = errorListener
    const callback = jest.fn()
    dispatcher.call(method, args, callback)
    expect(mockDb[nativeMethod]).toHaveBeenCalledTimes(1)
    const { error } = callback.mock.calls[0][0]
    expect(error.code).toBe('database_full')
    expect(error.sqliteCode).toBe('SQLITE_FULL')
    // The SQLite message and its extended code stay in the text
    expect(error.message).toBe(message)
    expect(errorListener).toHaveBeenCalledWith(error)
  })

  it('leaves a constraint failure without a code, but with its sqliteCode', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', options)
    mockDb.batchJSI = jest.fn(() => {
      throw new Error(
        'Failed to execute db update - sqlite error 1555 (UNIQUE constraint failed: tasks.id)',
      )
    })
    const callback = jest.fn()
    dispatcher.call('batch', [[]], callback)
    const { error } = callback.mock.calls[0][0]
    expect(error.code).toBe(undefined)
    expect(error.sqliteCode).toBe('SQLITE_CONSTRAINT_PRIMARYKEY')
  })
})
