// database.vacuum() on Node, for real, on files in .tmp/ that these tests read back from disk

import fs from 'fs'
import { appSchema, tableSchema } from '../../../../Schema'
import Database from '../../../../Database'
import Model from '../../../../Model'
import SQLiteAdapter from '../../index'
import DatabaseBridge from '../DatabaseBridge'

class Note extends Model {
  static table = 'notes'
}

const schema = appSchema({
  version: 1,
  tables: [tableSchema({ name: 'notes', columns: [{ name: 'title', type: 'string' }] })],
})

const deletedText = 'deleted-secret-text'
let path

beforeEach(() => {
  fs.mkdirSync('.tmp', { recursive: true })
  path = `${process.cwd()}/.tmp/vacuum${Math.random()}.db`
})

afterEach(() => {
  DatabaseBridge.closeAllConnections()
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(path + suffix, { force: true })
  }
})

async function open(options = {}) {
  const adapter = new SQLiteAdapter({ dbName: path, schema, ...options })
  await adapter.initializingPromise
  const { instance } = DatabaseBridge.connections[adapter._tag].driver.database
  instance.pragma('busy_timeout = 0')
  return { adapter, instance, database: new Database({ adapter, modelClasses: [Note] }) }
}

async function fillAndDelete(database) {
  const notes = database.get('notes')
  const create = (id, title) =>
    notes.prepareCreateFromDirtyRaw({ id, title: `${title} ${'x'.repeat(500)}` })
  await database.write(async () => {
    await database.batch([
      create('kept', 'kept'),
      ...Array.from({ length: 2000 }, (_, i) => create(`n${i}`, deletedText)),
    ])
    const records = await notes.query().fetch()
    await database.batch(
      records.filter(({ id }) => id !== 'kept').map((note) => note.prepareDestroyPermanently()),
    )
  })
}

const vacuum = (database) => database.write(() => database.vacuum())
const contains = (text) =>
  [path, `${path}-wal`, `${path}-journal`].some(
    (file) => fs.existsSync(file) && fs.readFileSync(file).includes(text),
  )
const noteIds = (instance) => instance.prepare('select id from notes').pluck().all()

it.each(['delete', 'wal'])(
  'shrinks the file and removes deleted text from it, journal_mode = %s',
  async (mode) => {
    const { database, instance } = await open()
    instance.pragma(`journal_mode = ${mode}`)
    await fillAndDelete(database)
    instance.pragma('wal_checkpoint(TRUNCATE)')
    const sizeBefore = fs.statSync(path).size
    expect(contains(deletedText)).toBe(true)

    await vacuum(database)

    expect(fs.statSync(path).size).toBeLessThan(sizeBefore / 5)
    expect(contains(deletedText)).toBe(false)
    expect(instance.pragma('journal_mode', { simple: true })).toBe(mode)
    expect(noteIds(instance)).toEqual(['kept'])
  },
)

it('in WAL mode, fails with database_busy while another connection reads, then finishes', async () => {
  const { database, instance } = await open()
  instance.pragma('journal_mode = wal')
  await fillAndDelete(database)
  const { instance: reader } = await open()
  reader.exec('begin; select count(*) from notes')

  await expect(vacuum(database)).rejects.toMatchObject({
    code: 'database_busy',
    sqliteCode: 'SQLITE_BUSY',
    message: expect.stringContaining('No data was lost, call vacuum() again'),
  })
  expect(noteIds(instance)).toEqual(['kept'])

  reader.exec('commit')
  await vacuum(database)
  expect(contains(deletedText)).toBe(false)
  expect(fs.statSync(`${path}-wal`).size).toBe(0)
})

it('leaves the database usable when it fails for another reason', async () => {
  const { database, instance } = await open()
  await fillAndDelete(database)
  instance.exec('begin')
  await expect(vacuum(database)).rejects.toMatchObject({
    code: 'database_error',
    sqliteCode: 'SQLITE_ERROR',
  })
  instance.exec('commit')
  expect(noteIds(instance)).toEqual(['kept'])
  await vacuum(database)
  expect(contains(deletedText)).toBe(false)
})

it('keeps an encrypted database encrypted, with its passphrase', async () => {
  const encryption = { passphrase: 'correct horse' }
  const { database, adapter } = await open({ encryption })
  await fillAndDelete(database)
  const sizeBefore = fs.statSync(path).size
  await vacuum(database)
  expect(fs.statSync(path).size).toBeLessThan(sizeBefore / 5)
  expect(contains('SQLite format 3')).toBe(false)
  await new Promise((resolve) => adapter.unsafeCloseConnection(resolve))

  const reopened = await open({ encryption })
  expect(noteIds(reopened.instance)).toEqual(['kept'])
})
