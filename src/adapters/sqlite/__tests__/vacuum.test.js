// SQLiteAdapter.vacuum() against a fake native dispatcher that answers later, as from the native
// background thread (fakeEncryptionNative.js)

import { appSchema, tableSchema } from '../../../Schema'
import { toPromise } from '../../../utils/fp/Result'
import SQLiteAdapter from '../index'
import * as makeDispatcherModule from '../makeDispatcher'
import { fake, installFakeNatives } from './fakeEncryptionNative'

jest.mock('../makeDispatcher', () => ({
  makeDispatcher: jest.fn(),
  getDispatcherType: jest.fn(() => 'nitro'),
  isEncryptionAvailable: jest.fn(() => true),
  getDatabaseEncryptionState: jest.fn(),
  encryptionUnavailableHint: jest.fn(() => ''),
}))

const schema = appSchema({
  version: 1,
  tables: [tableSchema({ name: 'notes', columns: [{ name: 'title', type: 'string' }] })],
})

beforeEach(() => installFakeNatives(makeDispatcherModule))

const turn = () => new Promise((resolve) => setTimeout(resolve, 0))
const vacuum = (adapter) => toPromise((callback) => adapter.vacuum(callback))
const getLocal = (adapter) => toPromise((callback) => adapter.getLocal('x', callback))

async function open(options = {}) {
  const adapter = new SQLiteAdapter({ dbName: 'test', schema, ...options })
  await adapter.initializingPromise
  await adapter._numberStorageConversion
  await turn()
  const native = fake.natives[fake.natives.length - 1]
  native.log.length = 0
  return { adapter, native }
}

describe.each([
  ['without encryption', {}],
  ['with encryption', { encryption: { passphrase: 'k1' } }],
])('SQLiteAdapter.vacuum() %s', (_name, options) => {
  it.each([[{ value: undefined }], [{ error: new Error('[database_busy] busy') }]])(
    'keeps other calls away from the database until it ends: %p',
    async (result) => {
      const { adapter, native } = await open(options)
      const vacuumed = vacuum(adapter).then(
        () => ({ value: undefined }),
        (error) => ({ error }),
      )
      await turn()
      const answers = Promise.all([
        getLocal(adapter),
        toPromise((cb) => adapter.unsafeCloseConnection(cb)),
      ])
      await turn()
      expect(native.log).toEqual(['vacuum'])
      native.answerVacuum(result)
      expect(await vacuumed).toEqual(result)
      await answers
      expect(native.log).toEqual(['vacuum', 'getLocal', 'unsafeCloseConnection'])
      // Straight through again
      adapter.getLocal('x', () => {})
      expect(native.log.length).toBe(4)
    },
  )

  it('runs vacuums one after another', async () => {
    const { adapter, native } = await open(options)
    const both = Promise.all([vacuum(adapter), vacuum(adapter), getLocal(adapter)])
    await turn()
    native.answerVacuum({ value: undefined })
    await turn()
    expect(native.log.filter((name) => name === 'vacuum').length).toBe(2)
    native.answerVacuum({ value: undefined })
    await both
  })

  it('releases the calls it holds when the native build is too old for it', async () => {
    const { adapter, native } = await open(options)
    const { call } = native
    native.call = (method, args, callback) => {
      if (method === 'vacuum') {
        throw Object.assign(new Error('no method vacuum'), { code: 'native_method_missing' })
      }
      call(method, args, callback)
    }
    await expect(vacuum(adapter)).rejects.toMatchObject({ code: 'native_method_missing' })
    expect(await getLocal(adapter)).toBe(null)
  })

  it('waits for the database to be set up, and for the number conversion', async () => {
    const adapter = new SQLiteAdapter({ dbName: 'test', schema, ...options })
    let finishConversion
    adapter._numberStorageConversion = new Promise((resolve) => {
      finishConversion = resolve
    })
    const vacuumed = vacuum(adapter)
    await adapter.initializingPromise
    await turn()
    const [native] = fake.natives
    expect(native.log).not.toContain('vacuum')
    // The conversion's own calls aren't held
    expect(await getLocal(adapter)).toBe(null)
    finishConversion('converted')
    await turn()
    expect(native.log).toContain('vacuum')
    native.answerVacuum({ value: undefined })
    await vacuumed
  })
})

it("SQLiteAdapter.vacuum() fails when the database couldn't be set up", async () => {
  const adapter = new SQLiteAdapter({ dbName: 'test', schema, onSetUpError: () => {} })
  await adapter.initializingPromise
  adapter._setUpError = new Error('broken')
  await expect(vacuum(adapter)).rejects.toThrow(
    /couldn't be set up, so vacuum\(\) can't run. broken/,
  )
  expect(fake.natives[0].log).not.toContain('vacuum')
})

it('SQLiteAdapter.vacuum() and a change of the encryption key wait for each other', async () => {
  const { adapter, native } = await open({ encryption: { passphrase: 'k1' } })
  const rekey = () => toPromise((callback) => adapter.unsafeChangeEncryptionKey('k2', callback))
  native.rekeyDelay = 20
  const first = rekey()
  const vacuumed = vacuum(adapter)
  const second = rekey()
  const read = getLocal(adapter)
  await first
  await turn()
  expect(
    native.log.filter((name) => name !== 'isEncrypted' && name !== 'unsafeQueryRaw').slice(0, 2),
  ).toEqual(['changeEncryptionKey', expect.any(String)])
  while (!native.answerVacuum) {
    await turn()
  }
  native.answerVacuum({ value: undefined })
  await Promise.all([vacuumed, second, read])
  expect(native.log.filter((name) => name === 'changeEncryptionKey').length).toBe(2)
  expect(native.log).toContain('getLocal')
})
