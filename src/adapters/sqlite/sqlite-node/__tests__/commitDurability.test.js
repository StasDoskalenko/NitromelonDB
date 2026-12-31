// SQLiteAdapter's commitDurability through encrypting, re-keying and decrypting on Node. Decrypting
// replaces the file and reopens the connection; the pragmas are per connection, so they must be
// set again then (as natively, where Database::connectionSql_ runs again after a reopen).

import fs from 'fs'
import { appSchema, tableSchema } from '../../../../Schema'
import Database from '../../../../Database'
import SQLiteAdapter from '../../index'
import DatabaseBridge from '../DatabaseBridge'
import { decryptedCopyPath } from '../encryption'

const schema = appSchema({
  version: 1,
  tables: [tableSchema({ name: 'notes', columns: [{ name: 'title', type: 'string' }] })],
})

let paths = []

function tempPath() {
  if (!fs.existsSync('.tmp')) {
    fs.mkdirSync('.tmp')
  }
  const path = `${process.cwd()}/.tmp/durability${Math.random()}.db`
  paths.push(path)
  return path
}

async function open(dbName, options) {
  const adapter = new SQLiteAdapter({ dbName, schema, ...options })
  await adapter.initializingPromise
  return new Database({ adapter, modelClasses: [] })
}

const call = (database, method, args) =>
  new Promise((resolve, reject) =>
    database.adapter.underlyingAdapter._dispatcher.call(method, args, (result) =>
      result.error ? reject(result.error) : resolve(result.value),
    ),
  )

const pragmas = async (database) =>
  (
    await call(database, 'unsafeQueryRaw', [
      'select (select synchronous from pragma_synchronous) as synchronous, (select fullfsync from pragma_fullfsync) as fullfsync',
      [],
    ])
  )[0]

afterEach(() => {
  DatabaseBridge.closeAllConnections()
  paths.forEach((path) => {
    ;['', '-wal', '-shm', '-journal'].forEach((suffix) => {
      ;[path, decryptedCopyPath(path)].forEach((file) => {
        if (fs.existsSync(file + suffix)) fs.unlinkSync(file + suffix)
      })
    })
  })
  paths = []
})

describe('SQLiteAdapter commitDurability on Node', () => {
  it.each([
    ['full', { synchronous: 2, fullfsync: process.platform === 'darwin' ? 1 : 0 }],
    ['normal', { synchronous: 1, fullfsync: 0 }],
  ])(
    '%s holds through encrypting, re-keying and decrypting',
    async (commitDurability, expected) => {
      const path = tempPath()
      const database = await open(path, {
        commitDurability,
        encryption: { passphrase: 'k1', ifUnencrypted: 'open' },
      })
      expect(await pragmas(database)).toEqual(expected)

      await database.write(() => database.unsafe_EncryptDB('k1'))
      expect(await pragmas(database)).toEqual(expected)

      await database.write(() => database.unsafe_EncryptDB('k2'))
      expect(await pragmas(database)).toEqual(expected)

      // Decrypting reopens the connection on a new file
      await database.write(() => database.unsafe_DecryptDB())
      expect(await database.isDBEncrypted()).toBe(false)
      expect(await pragmas(database)).toEqual(expected)
    },
  )
})
