/* eslint-disable jest/no-standalone-expect */
import { toPromise } from '../../../utils/fp/Result'
import { taskQuery } from '../helpers'
import { createFileAdapter, openFileAdapter } from './helpers'

/**
 * Database-level adapter tests (LocalStorage, ID cache across reopen, closing the connection).
 */
export default (it) => {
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
