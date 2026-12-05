/* global globalThis */
// The native dispatcher runs on React Native and on NitroUI (nitro-ui/). NitroUI's Hermes has no
// `global` (React Native's alias for `globalThis`), so the dispatcher must only use `globalThis`.

import { makeDispatcher } from '../index.native'

jest.mock('../../../../nitro/index', () => ({
  nitromelon: { createAdapter: jest.fn(), provideSyncJson: jest.fn() },
}))

const { nitromelon } = require('../../../../nitro/index')

function fakeNativeDatabase() {
  return {
    onMemoryWarning: jest.fn(),
    query: jest.fn(() => []),
    queryJSI: jest.fn(() => [{ id: 'a' }]),
    // Column names first, then rows (see Database::queryAsArray)
    queryAsArray: jest.fn(() => [['id'], ['b']]),
  }
}

// Removes `global` only while the (synchronous) dispatcher runs: Jest itself needs it in between
function queryWithoutGlobal(dispatcher) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'global')
  let result
  delete globalThis.global
  try {
    dispatcher.call('query', ['tasks', 'select * from tasks', []], (value) => {
      result = value
    })
  } finally {
    Object.defineProperty(globalThis, 'global', descriptor)
  }
  return result
}

describe('native dispatcher on a host without `global`', () => {
  let db

  beforeEach(() => {
    db = fakeNativeDatabase()
    nitromelon.createAdapter.mockReturnValue(db)
  })

  afterEach(() => {
    delete globalThis.HermesInternal
  })

  it('uses the raw-JSI query on Hermes', () => {
    globalThis.HermesInternal = {}
    const dispatcher = makeDispatcher('nitro', 1, 'test', { usesExclusiveLocking: false })
    const result = queryWithoutGlobal(dispatcher)
    expect(result.error).toBeUndefined()
    expect(result.value).toEqual([{ id: 'a' }])
    expect(db.queryJSI).toHaveBeenCalledTimes(1)
    expect(db.queryAsArray).not.toHaveBeenCalled()
  })

  it('uses queryAsArray off Hermes', () => {
    const dispatcher = makeDispatcher('nitro', 1, 'test', { usesExclusiveLocking: false })
    const result = queryWithoutGlobal(dispatcher)
    expect(result.error).toBeUndefined()
    expect(db.queryAsArray).toHaveBeenCalledTimes(1)
    expect(db.queryJSI).not.toHaveBeenCalled()
  })
})
