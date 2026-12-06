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

import { makeDispatcher } from './index.native'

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
})
