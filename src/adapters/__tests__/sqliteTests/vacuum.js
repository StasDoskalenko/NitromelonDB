/* eslint-disable jest/no-standalone-expect */
import { toPromise } from '../../../utils/fp/Result'
import { taskQuery } from '../helpers'
import { cleanupDb, execOnConnection, fileDbName, openFileAdapter } from './helpers'

const isNative = (platform) => ['ios', 'android', 'windows'].includes(platform)

const select = (underlying, sql) =>
  toPromise((callback) => underlying._dispatcher.call('unsafeQueryRaw', [sql, []], callback))
const selectValue = async (underlying, sql) => Object.values((await select(underlying, sql))[0])[0]

const close = (underlying) => toPromise((callback) => underlying.unsafeCloseConnection(callback))

const text = 'a deleted row '.repeat(100)
const record = (i) => ['create', 'tasks', { id: `t${i}`, text1: `${i} ${text}`, order: i }]

// 1000 rows of about 1.5 kB, of which all but t0...t9 are deleted
async function fillAndDelete(adapter) {
  await adapter.batch(Array.from({ length: 1000 }, (_, i) => record(i)))
  await adapter.setLocal('key', 'value')
  await adapter.batch(
    Array.from({ length: 990 }, (_, i) => ['destroyPermanently', 'tasks', `t${i + 10}`]),
  )
}

const snapshot = async ({ adapter, underlying }) => ({
  rows: await select(underlying, 'select * from tasks order by id'),
  objects: await select(underlying, 'select type, name, sql from sqlite_master order by name'),
  version: await selectValue(underlying, 'pragma user_version'),
  local: await adapter.getLocal('key'),
})

async function failure(promise) {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected a rejection')
}

/**
 * database.vacuum(), on database files.
 */
export default (it) => {
  const itWithFiles = (name, test) =>
    it(name, async (_adapter, AdapterClass, _extra, platform) => {
      if (AdapterClass.name === 'LokiJSAdapter') return
      const dbName = fileDbName(platform)
      const opened = []
      const open = async () => {
        const result = await openFileAdapter(dbName)
        opened.push(result.underlying)
        return result
      }
      try {
        await test(open, platform)
      } finally {
        await Promise.all(opened.map(close))
        cleanupDb(dbName, platform)
      }
    })

  itWithFiles('vacuum() shrinks the file and keeps everything in it', async (open, platform) => {
    const database = await open()
    const { adapter, underlying } = database
    await fillAndDelete(adapter)
    const before = await snapshot(database)
    const pagesBefore = await selectValue(underlying, 'pragma page_count')
    expect(before.rows.length).toBe(10)
    expect((await selectValue(underlying, 'pragma freelist_count')) > 100).toBe(true)

    expect(await adapter.vacuum()).toBe(undefined)

    expect((await selectValue(underlying, 'pragma page_count')) < pagesBefore / 5).toBe(true)
    expect(await selectValue(underlying, 'pragma freelist_count')).toBe(0)
    expect(await selectValue(underlying, 'pragma integrity_check')).toBe('ok')
    expect(await snapshot(database)).toEqual(before)
    if (isNative(platform)) {
      expect(await selectValue(underlying, 'pragma journal_mode')).toBe('wal')
      // Nothing is left in the WAL
      expect((await select(underlying, 'pragma wal_checkpoint'))[0].log).toBe(0)
    }

    // The connection, and its cache of the records JS has, still work
    expect(await adapter.find('tasks', 't1')).toBe('t1')
    await adapter.batch([record('new')])
    expect(await adapter.count(taskQuery())).toBe(11)
    await adapter.vacuum()

    await close(underlying)
    const { adapter: reopened } = await open()
    expect(await reopened.count(taskQuery())).toBe(11)
    expect((await reopened.find('tasks', 't1')).text1).toBe(`1 ${text}`)
  })

  for (const [what, begin] of [
    ['reading', 'begin; select count(*) from tasks;'],
    ['writing', 'begin immediate;'],
  ]) {
    itWithFiles(
      `vacuum() fails with database_busy while another connection is ${what}, then works`,
      async (open, platform) => {
        // Web: one connection per file in the worker. Another tab waits for the lock
        if (platform === 'web') return
        const database = await open()
        const { adapter, underlying } = database
        await fillAndDelete(adapter)
        const before = await snapshot(database)
        const { underlying: other } = await open()
        await execOnConnection(underlying, platform, 'pragma busy_timeout = 0;')
        await execOnConnection(other, platform, begin)

        const error = await failure(adapter.vacuum())
        expect(error.code).toBe('database_busy')
        expect(error.sqliteCode).toMatch(/^SQLITE_BUSY/)
        expect(error.message).toContain('No data was lost, call vacuum() again')
        expect(await snapshot(database)).toEqual(before)

        await execOnConnection(other, platform, 'commit;')
        await adapter.vacuum()
        expect(await selectValue(underlying, 'pragma freelist_count')).toBe(0)
        expect(await snapshot(database)).toEqual(before)
        expect(await select(other, 'select * from tasks order by id')).toEqual(before.rows)
        await adapter.batch([record('new')])
        expect(await adapter.count(taskQuery())).toBe(11)
      },
    )
  }

  itWithFiles('calls made during a vacuum() wait for it, and keep their order', async (open) => {
    const { adapter } = await open()
    await fillAndDelete(adapter)
    const answers = []
    const log = (name) => (value) => answers.push([name, value])
    const vacuum = adapter.vacuum().then(log('vacuum'))
    // Until the vacuum has started
    await new Promise((resolve) => setTimeout(resolve, 0))
    await Promise.all([
      vacuum,
      adapter.batch([record('new')]).then(log('batch')),
      adapter.count(taskQuery()).then(log('count')),
      adapter.vacuum().then(log('vacuum')),
      adapter.batch([['destroyPermanently', 'tasks', 'tnew']]).then(log('batch')),
      adapter.count(taskQuery()).then(log('count')),
    ])
    expect(answers.filter(([name]) => name === 'count')).toEqual([
      ['count', 11],
      ['count', 10],
    ])
    expect(answers.length).toBe(6)
  })

  itWithFiles('closing the connection during a vacuum() waits for it', async (open) => {
    const { adapter, underlying } = await open()
    await fillAndDelete(adapter)
    const vacuum = adapter.vacuum()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await Promise.all([vacuum, close(underlying)])
    await failure(adapter.vacuum())

    const { adapter: reopened, underlying: reopenedUnderlying } = await open()
    expect(await selectValue(reopenedUnderlying, 'pragma freelist_count')).toBe(0)
    expect(await reopened.count(taskQuery())).toBe(10)
  })
}
