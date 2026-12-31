/* eslint-disable jest/no-standalone-expect */
import naughtyStrings from '../../__tests__/utils/naughtyStrings'

import expectToRejectWithMessage from '../../__tests__/utils/expectToRejectWithMessage'
import Model from '../../Model'
import Query from '../../Query'
import { sanitizedRaw } from '../../RawRecord'
import * as Q from '../../QueryDescription'
import { appSchema, tableSchema } from '../../Schema'
import { schemaMigrations, createTable, addColumns, destroyTable } from '../../Schema/migrations'

import {
  matchTests,
  naughtyMatchTests,
  naughtyLikeMatchTests,
  joinTests,
} from '../../__tests__/databaseTests'
import DatabaseAdapterCompat from '../compat'
import {
  testSchema,
  taskQuery,
  mockTaskRaw,
  performMatchTest,
  performJoinTest,
  expectSortedEqual,
  MockTask,
  MockSyncTestRecord,
  mockProjectRaw,
  mockTagAssignmentRaw,
  projectQuery,
  modelQuery,
} from './helpers'

class BadModel extends Model {
  static table = 'nonexistent'
}

// Function/class names are minified in the production Expo bundle. Prefer the
// adapter's stable public dispatcher discriminator when identifying SQLite.
const isSQLiteAdapter = (adapter, AdapterClass) =>
  AdapterClass.name === 'SQLiteAdapter' ||
  ['nitro', 'asynchronous', 'wa-sqlite'].includes(adapter.underlyingAdapter?.dispatcherType)

const withTestDatabaseSuffix = (options, suffix) => {
  const { dbName } = options
  if (!dbName) {
    return options
  }
  // The harness's baseline adapter has already initialized dbName with testSchema.
  // Insert the suffix before URI parameters so custom-schema migration tests start empty.
  const queryIndex = dbName.indexOf('?')
  const isolatedDbName =
    queryIndex === -1
      ? `${dbName}-${suffix}`
      : `${dbName.slice(0, queryIndex)}-${suffix}${dbName.slice(queryIndex)}`
  return { ...options, dbName: isolatedDbName }
}

export default () => {
  const commonTests = []
  const it = (name, test) => commonTests.push([name, test])
  it.only = (name, test) => commonTests.push([name, test, true])
  it('validates adapter options', async (_adapter, AdapterClass, extraAdapterOptions) => {
    const schema = { ...testSchema, version: 10 }
    let adapterNumber = 0

    const makeAdapter = (options) => {
      adapterNumber += 1
      const validationDbName = extraAdapterOptions.dbName
        ? `${extraAdapterOptions.dbName}-validation-${adapterNumber}`
        : undefined
      return new AdapterClass({
        ...extraAdapterOptions,
        schema,
        ...options,
        ...(validationDbName ? { dbName: validationDbName } : {}),
      })
    }
    const adapterWithMigrations = (migrations) => makeAdapter({ migrations })

    expect(() => adapterWithMigrations({ migrations: [] })).toThrow(/use schemaMigrations()/)

    // OK migrations passed
    const adapterWithRealMigrations = (migrations) =>
      adapterWithMigrations(schemaMigrations({ migrations }))

    expect(() => adapterWithRealMigrations([{ toVersion: 10, steps: [] }])).not.toThrow()
    expect(() =>
      adapterWithRealMigrations([
        { toVersion: 10, steps: [] },
        { toVersion: 9, steps: [] },
      ]),
    ).not.toThrow()

    // Empty migrations only allowed if version 1
    expect(() =>
      makeAdapter({
        schema: { ...testSchema, version: 1 },
        migrations: schemaMigrations({ migrations: [] }),
      }),
    ).not.toThrow()
    expect(() => adapterWithRealMigrations([])).toThrow(/Missing migration/)

    // Migrations can't be newer than schema
    expect(() => adapterWithRealMigrations([{ toVersion: 11, steps: [] }])).toThrow(
      /migrations can't be newer than schema/i,
    )
    // Migration to latest version must be present
    expect(() =>
      adapterWithRealMigrations([
        { toVersion: 9, steps: [] },
        { toVersion: 8, steps: [] },
      ]),
    ).toThrow(/Missing migration/)
  })
  it('can query and count on empty db', async (adapter) => {
    const query = taskQuery()
    expect(await adapter.query(query)).toEqual([])
    expect(await adapter.count(query)).toBe(0)
  })
  it('can create and find records (sanity test)', async (adapter) => {
    const record = mockTaskRaw({ id: 'abc', text1: 'bar', order: 1 })
    await adapter.batch([['create', 'tasks', record]])
    expect(await adapter.find('tasks', 'abc')).toBe('abc')
  })
  it('can find records by ID', async (_adapter) => {
    let adapter = _adapter

    // add a record
    const s1 = mockTaskRaw({ id: 's1', text1: 'bar', order: 1 })
    await adapter.batch([['create', 'tasks', s1]])

    // returns cached ID after create
    expect(await adapter.find('tasks', 's1')).toBe('s1')

    // add more, restart app
    const s2 = mockTaskRaw({ id: 's2', bool1: true, order: 2 })
    const s3 = mockTaskRaw({ id: 's3', text1: 'baz' })
    await adapter.batch([
      ['create', 'tasks', s2],
      ['create', 'tasks', s3],
    ])
    adapter = await adapter.testClone()

    // returns raw if not cached
    expect(await adapter.find('tasks', 's2')).toEqual(s2)
    expect(await adapter.find('tasks', 's3')).toEqual(s3)

    // caches records after first find
    expect(await adapter.find('tasks', 's2')).toBe('s2')

    // returns null if not found
    expect(await adapter.find('tasks', 's4')).toBe(null)
  })
  it('can cache non-global IDs on find', async (_adapter) => {
    let adapter = _adapter

    // add a record
    const s1 = mockTaskRaw({ id: 'id1', text1: 'bar', order: 1 })
    await adapter.batch([['create', 'tasks', s1]])

    // returns null if not found in a different table
    expect(await adapter.find('projects', 'id1')).toBe(null)

    const p1 = mockProjectRaw({ id: 'id1', num1: 1, text1: 'foo' })
    await adapter.batch([['create', 'projects', p1]])

    // returns cached ID after create
    expect(await adapter.find('projects', 'id1')).toBe('id1')

    // add more project, restart app
    const p2 = mockProjectRaw({ id: 'id2', num1: 1, text1: 'foo' })
    await adapter.batch([['create', 'projects', p2]])
    adapter = await adapter.testClone()

    const s2 = mockTaskRaw({ id: 'id2', text1: 'baz', order: 2 })
    await adapter.batch([['create', 'tasks', s2]])

    // returns cached ID after create
    expect(await adapter.find('tasks', 'id2')).toBe('id2')

    // returns raw if not cached for a different table
    expect(await adapter.find('projects', 'id2')).toEqual(p2)
    // returns cached ID after previous find
    expect(await adapter.find('projects', 'id2')).toBe('id2')
  })
  it('can cache non-global IDs on query', async (_adapter) => {
    let adapter = _adapter

    // add a record
    const s1 = mockTaskRaw({ id: 'id1', text1: 'bar', order: 1 })
    await adapter.batch([['create', 'tasks', s1]])

    // returns empty array
    expectSortedEqual(await adapter.query(projectQuery()), [])

    const p1 = mockProjectRaw({ id: 'id1', num1: 1, text1: 'foo' })
    await adapter.batch([['create', 'projects', p1]])

    // returns cached ID after create
    expectSortedEqual(await adapter.query(projectQuery()), ['id1'])

    // add more project, restart app
    const p2 = mockProjectRaw({ id: 'id2', num1: 1, text1: 'foo' })
    await adapter.batch([['create', 'projects', p2]])
    adapter = await adapter.testClone()

    const s2 = mockTaskRaw({ id: 'id2', text1: 'baz', order: 2 })
    await adapter.batch([['create', 'tasks', s2]])

    // returns cached IDs after create
    expectSortedEqual(await adapter.query(taskQuery()), [s1, 'id2'])

    // returns raw if not cached for a different table
    expectSortedEqual(await adapter.query(projectQuery()), [p1, p2])
    // returns cached IDs after previous query
    expectSortedEqual(await adapter.query(taskQuery()), ['id1', 'id2'])
  })
  it('sanitizes records on find', async (_adapter) => {
    let adapter = _adapter
    const tt1 = { id: 'tt1', task_id: 'abcdef' } // Unsanitized raw!

    await adapter.batch([['create', 'tag_assignments', tt1]])
    adapter = await adapter.testClone()

    expect(await adapter.find('tag_assignments', 'tt1')).toEqual(
      sanitizedRaw(tt1, testSchema.tables.tag_assignments),
    )
  })
  it('can query and count records', async (adapter) => {
    const record1 = mockTaskRaw({ id: 't1', text1: 'bar', bool1: false, order: 1 })
    const record2 = mockTaskRaw({ id: 't2', text1: 'baz', bool1: true, order: 2 })
    const record3 = mockTaskRaw({ id: 't3', text1: 'abc', bool1: false, order: 3 })

    await adapter.batch([
      ['create', 'tasks', record1],
      ['create', 'tasks', record2],
      ['create', 'tasks', record3],
    ])

    // all records
    expectSortedEqual(await adapter.query(taskQuery()), ['t1', 't2', 't3'])
    expect(await adapter.count(taskQuery())).toBe(3)

    // some records
    expectSortedEqual(await adapter.query(taskQuery(Q.where('bool1', false))), ['t1', 't3'])
    expectSortedEqual(await adapter.query(taskQuery(Q.where('order', 2))), ['t2'])
    expectSortedEqual(await adapter.query(taskQuery(Q.where('order', 3))), ['t3'])

    expect(await adapter.count(taskQuery(Q.where('bool1', false)))).toBe(2)

    // no records
    expectSortedEqual(await adapter.query(taskQuery(Q.where('text1', 'nope'))), [])
    expect(await adapter.count(taskQuery(Q.where('text1', 'nope')))).toBe(0)
    expect(await adapter.count(taskQuery(Q.where('order', 4)))).toBe(0)
  })
  it('compacts query results', async (_adapter) => {
    let adapter = _adapter
    const queryAll = () => adapter.query(taskQuery())

    // add records, restart app
    const s1 = mockTaskRaw({ id: 's1', order: 1 })
    const s2 = mockTaskRaw({ id: 's2', order: 2 })
    await adapter.batch([
      ['create', 'tasks', s1],
      ['create', 'tasks', s2],
    ])
    adapter = await adapter.testClone()

    // first time we see it, get full object
    expectSortedEqual(await queryAll(), [s1, s2])

    // cached next time
    expect(await queryAll()).toEqual(['s1', 's2'])

    // updating doesn't change anything
    await adapter.batch([['update', 'tasks', s2]])
    expect(await queryAll()).toEqual(['s1', 's2'])

    // records added via adapter get cached automatically
    const s3 = mockTaskRaw({ id: 's3' })
    await adapter.batch([['create', 'tasks', s3]])
    expect(await queryAll()).toEqual(['s1', 's2', 's3'])

    // remove and re-add and it appears again
    await adapter.batch([['destroyPermanently', 'tasks', s3.id]])
    expect(await queryAll()).toEqual(['s1', 's2'])

    const s3New = mockTaskRaw({ id: 's3', bool1: true })
    await adapter.batch([['create', 'tasks', s3New]])
    expect(await queryAll()).toEqual(['s1', 's2', 's3'])

    // restart app, doesn't have the records
    adapter = await adapter.testClone()
    expectSortedEqual(await queryAll(), [s1, s2, s3New])
  })
  it('sanitizes records on query', async (_adapter) => {
    let adapter = _adapter
    // Unsanitized raw!
    const t1 = { id: 't1', text1: 'foo', order: 1 }
    const t2 = { id: 't2', text2: 'bar', order: 2 }

    await adapter.batch([
      ['create', 'tasks', t1],
      ['create', 'tasks', t2],
    ])
    adapter = await adapter.testClone()

    expectSortedEqual(await adapter.query(taskQuery()), [
      sanitizedRaw(t1, testSchema.tables.tasks),
      sanitizedRaw(t2, testSchema.tables.tasks),
    ])
  })
  it('returns a COPY of the data', async (_adapter) => {
    let adapter = _adapter
    const raw = mockTaskRaw({ id: 't1', text1: 'bar' })
    const originalRaw = { ...raw }
    await adapter.batch([['create', 'tasks', raw]])

    adapter = await adapter.testClone()
    const fetchedRaw = await adapter.find('tasks', 't1')

    // data is equal but not the same reference
    expect(fetchedRaw).toEqual(originalRaw)
    expect(fetchedRaw).toEqual(raw)
    expect(fetchedRaw).not.toBe(raw)

    // make sure same is true for query
    adapter = await adapter.testClone()
    const [queriedRaw] = await adapter.query(taskQuery())
    expect(queriedRaw).toEqual(originalRaw)
    expect(queriedRaw).not.toBe(raw)
  })
  it('can query record IDs', async (_adapter) => {
    let adapter = _adapter
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 's1', order: 1 })],
      ['create', 'tasks', mockTaskRaw({ id: 's2', order: 2 })],
    ])

    // reloading adapter to make sure we don't accidentally just use normal query
    adapter = await adapter.testClone()
    expect(await adapter.queryIds(taskQuery())).toEqual(['s1', 's2'])
    expect(await adapter.queryIds(taskQuery())).toEqual(['s1', 's2'])
  })
  it('can permanently destroy records matching a query, without fetching them first', async (_adapter) => {
    let adapter = _adapter
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 's1', order: 1, bool1: true })],
      ['create', 'tasks', mockTaskRaw({ id: 's2', order: 2, bool1: true })],
      ['create', 'tasks', mockTaskRaw({ id: 's3', order: 3, bool1: false })],
    ])

    // reload so nothing is cached in this adapter instance -- exercises the "nobody has fetched
    // these records" path, not just the "records happen to already be cached" one
    adapter = await adapter.testClone()

    const destroyedIds = await adapter.destroyMatching(taskQuery(Q.where('bool1', true)), true)
    expect(destroyedIds.slice().sort()).toEqual(['s1', 's2'])
    expect(await adapter.queryIds(taskQuery())).toEqual(['s3'])

    // destroying again (nothing left matching) is a safe no-op
    expect(await adapter.destroyMatching(taskQuery(Q.where('bool1', true)), true)).toEqual([])
  })
  it('can mark records as deleted matching a query', async (_adapter) => {
    let adapter = _adapter
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 's1', order: 1, bool1: true })],
      ['create', 'tasks', mockTaskRaw({ id: 's2', order: 2, bool1: false })],
    ])
    adapter = await adapter.testClone()

    const affectedIds = await adapter.destroyMatching(taskQuery(Q.where('bool1', true)), false)
    expect(affectedIds).toEqual(['s1'])
    // markAsDeleted records are excluded from ordinary queries (Q.queryWithoutDeleted)
    expect(await adapter.queryIds(taskQuery())).toEqual(['s2'])
    // but the row still physically exists, unlike a permanent destroy
    expect(await adapter.getDeletedRecords('tasks')).toEqual(['s1'])
  })
  it('can destroy every record when the query has no conditions at all', async (_adapter) => {
    let adapter = _adapter
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 's1' })],
      ['create', 'tasks', mockTaskRaw({ id: 's2' })],
    ])
    adapter = await adapter.testClone()

    const destroyedIds = await adapter.destroyMatching(taskQuery(), true)
    expect(destroyedIds.slice().sort()).toEqual(['s1', 's2'])
    expect(await adapter.queryIds(taskQuery())).toEqual([])
  })
  it('destroying matching returns an empty array when nothing matches', async (adapter) => {
    expect(await adapter.destroyMatching(taskQuery(Q.where('text1', 'nope')), true)).toEqual([])
  })
  it('can unsafely query raws with SQL', async (adapter, AdapterClass) => {
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 't1', order: 1, text1: 'hello' })],
      ['create', 'tasks', mockTaskRaw({ id: 't2', order: 2, text1: 'foo' })],
      ['create', 'tasks', mockTaskRaw({ id: 't3', order: 3, text1: 'bar' })],
      ['create', 'tag_assignments', mockTagAssignmentRaw({ id: 'ta1', task_id: 't1', num1: 5 })],
      ['create', 'tag_assignments', mockTagAssignmentRaw({ id: 'ta2', task_id: 't1', num1: 9 })],
      ['create', 'tag_assignments', mockTagAssignmentRaw({ id: 'ta3', task_id: 't3', num1: 3 })],
    ])

    if (isSQLiteAdapter(adapter, AdapterClass)) {
      expect(
        await adapter.unsafeQueryRaw(
          taskQuery(Q.unsafeSqlQuery('select * from tasks where text1 = ?', ['bad'])),
        ),
      ).toEqual([])
      expect(
        await adapter.unsafeQueryRaw(
          taskQuery(
            Q.unsafeSqlQuery(
              'select tasks.text1, count(tag_assignments.id) as tags, sum(tag_assignments.num1) as magic from tasks' +
                ' left join tag_assignments on tasks.id = tag_assignments.task_id' +
                ' group by tasks.id' +
                ' order by tasks."order" desc',
            ),
          ),
        ),
      ).toEqual([
        { text1: 'bar', tags: 1, magic: 3 },
        { text1: 'foo', tags: 0, magic: null },
        { text1: 'hello', tags: 2, magic: 14 },
      ])
    } else if (AdapterClass.name === 'LokiJSAdapter') {
      expect(await adapter.unsafeQueryRaw(taskQuery(Q.unsafeLokiTransform(() => [])))).toEqual([])
      expect(
        await adapter.unsafeQueryRaw(
          taskQuery(
            Q.unsafeLokiTransform((raws, loki) =>
              raws
                .sort((a, b) => b.order - a.order)
                .map((raw) => {
                  const { id, text1 } = raw
                  const assignments = loki
                    .getCollection('tag_assignments')
                    .find({ task_id: id })
                    .map((ta) => ta.num1)
                  return {
                    text1,
                    tags: assignments.length,
                    magic: assignments.length ? assignments.reduce((a, b) => a + b) : null,
                  }
                }),
            ),
          ),
        ),
      ).toEqual([
        { text1: 'bar', tags: 1, magic: 3 },
        { text1: 'foo', tags: 0, magic: null },
        { text1: 'hello', tags: 2, magic: 14 },
      ])
    }
  })
  it('can update records', async (_adapter) => {
    let adapter = _adapter
    const raw = mockTaskRaw({ id: 't1', text1: 'bar' })
    await adapter.batch([['create', 'tasks', raw]])
    raw.bool1 = true
    raw.order = 2
    await adapter.batch([['update', 'tasks', raw]])

    adapter = await adapter.testClone()
    const fetchedUpdatedRaw = await adapter.find('tasks', 't1')

    // check raws are equal (but a copy)
    expect(fetchedUpdatedRaw.bool1).toBe(true)
    expect(fetchedUpdatedRaw.order).toBe(2)
    expect(fetchedUpdatedRaw).toEqual(raw)
    expect(fetchedUpdatedRaw).not.toBe(raw)
  })
  it('can mark records as deleted', async (adapter) => {
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1' })
    await adapter.batch([['create', 'tasks', m1]])
    expect(await adapter.query(taskQuery())).toEqual(['t1'])

    await adapter.batch([['markAsDeleted', 'tasks', m1.id]])
    expect(await adapter.query(taskQuery())).toEqual([])

    // Check that the record is removed from cache
    // HACK: Set _status to reveal the record in query (if record was cached, there would only be ID)
    m1._status = 'synced'
    await adapter.batch([['update', 'tasks', m1]])
    expectSortedEqual(await adapter.query(taskQuery()), [m1])
  })
  it('can destroy records permanently', async (adapter) => {
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1' })
    const m2 = mockTaskRaw({ id: 't2', text1: 'bar2' })
    await adapter.batch([
      ['create', 'tasks', m1],
      ['create', 'tasks', m2],
    ])
    expect(await adapter.query(taskQuery())).toEqual(['t1', 't2'])

    await adapter.batch([
      ['destroyPermanently', 'tasks', m1.id],
      ['markAsDeleted', 'tasks', m2.id],
    ])
    expect(await adapter.query(taskQuery())).toEqual([])
    await adapter.batch([['destroyPermanently', 'tasks', m2.id]])
    expect(await adapter.query(taskQuery())).toEqual([])
  })
  it('can destroy permanently records already destroyed', async (adapter) => {
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1' })
    await adapter.batch([['create', 'tasks', m1]])
    expect(await adapter.query(taskQuery())).toEqual(['t1'])

    await adapter.batch([['destroyPermanently', 'tasks', m1.id]])
    expect(await adapter.query(taskQuery())).toEqual([])

    // this should not throw even though m1 is not present
    await adapter.batch([['destroyPermanently', 'tasks', m1.id]])
  })
  it('can get deleted record ids', async (adapter) => {
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1', order: 1 })
    const m2 = mockTaskRaw({ id: 't2', text1: 'bar2', order: 2 })
    await adapter.batch([
      ['create', 'tasks', m1],
      ['markAsDeleted', 'tasks', m1.id],
      ['create', 'tasks', m2],
      ['create', 'tasks', mockTaskRaw({ id: 't3', text1: 'bar3' })],
      ['markAsDeleted', 'tasks', m2.id],
    ])
    expectSortedEqual(await adapter.getDeletedRecords('tasks'), ['t2', 't1'])
  })
  it('can destroy deleted records', async (adapter) => {
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1', order: 1 })
    const m2 = mockTaskRaw({ id: 't2', text1: 'bar2', order: 2 })
    const m3 = mockTaskRaw({ id: 't3', text1: 'bar3', order: 3 })
    await adapter.batch([
      ['create', 'tasks', m1],
      ['create', 'tasks', m2],
      ['create', 'tasks', m3],
      ['create', 'tasks', mockTaskRaw({ id: 't4', text1: 'bar4' })],
    ])
    await adapter.batch([
      ['markAsDeleted', 'tasks', m1.id],
      ['markAsDeleted', 'tasks', m2.id],
      ['markAsDeleted', 'tasks', m3.id],
    ])

    await adapter.destroyDeletedRecords('tasks', ['t1', 't2'])
    expectSortedEqual(await adapter.getDeletedRecords('tasks'), ['t3'])
    expectSortedEqual(await adapter.query(taskQuery()), ['t4'])
    expect(await adapter.find('tasks', 't1')).toBeNull()
    expect(await adapter.find('tasks', 't2')).toBeNull()
  })
  it('destroyDeletedRecords can handle unsafe strings', async (adapter) => {
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1', order: 1 })
    const m2 = mockTaskRaw({ id: 't2', text1: 'bar2', order: 2 })
    const m3 = mockTaskRaw({ id: 't3', text1: 'bar3', order: 3 })
    await adapter.batch([
      ['create', 'tasks', m1],
      ['create', 'tasks', m2],
      ['create', 'tasks', m3],
    ])
    await adapter.batch([
      ['markAsDeleted', 'tasks', m1.id],
      ['markAsDeleted', 'tasks', m2.id],
      ['markAsDeleted', 'tasks', m3.id],
    ])

    await adapter.destroyDeletedRecords('tasks', ["') or 1=1 --"])
    expectSortedEqual(await adapter.getDeletedRecords('tasks'), ['t1', 't2', 't3'])
    expectSortedEqual(await adapter.query(taskQuery()), [])

    await adapter.destroyDeletedRecords('tasks', ["'); insert into tasks (id) values ('t4') --"])
    expectSortedEqual(await adapter.query(taskQuery()), [])
  })
  it('can run mixed batches', async (_adapter) => {
    let adapter = _adapter
    const m1 = mockTaskRaw({ id: 't1', text1: 'bar' })
    const m3 = mockTaskRaw({ id: 't3' })
    const m4 = mockTaskRaw({ id: 't4' })

    await adapter.batch([['create', 'tasks', m1]])

    m1.bool1 = true
    const m2 = mockTaskRaw({ id: 't2', text1: 'bar', bool2: true, order: 2 })

    await adapter.batch([
      ['create', 'tasks', m3],
      ['create', 'tasks', m4],
      ['destroyPermanently', 'tasks', m3.id],
      ['update', 'tasks', m1],
      ['create', 'tasks', m2],
      ['markAsDeleted', 'tasks', m4.id],
    ])

    adapter = await adapter.testClone()
    const fetched1 = await adapter.find('tasks', 't1')
    expect(fetched1.bool1).toBe(true)
    expect(fetched1).toEqual(m1)

    const fetched2 = await adapter.find('tasks', 't2')
    expect(fetched2.bool2).toBe(true)

    expect(await adapter.find('tasks', 't3')).toBeNull()
    expect(await adapter.query(taskQuery())).toEqual(['t1', 't2'])

    expect(await adapter.getDeletedRecords('tasks')).toEqual(['t4'])
  })
  // B4: Mixed large batch across ≥3 tables in one call
  it('can run mixed batch across multiple tables', async (adapter) => {
    // Seed initial data
    const task1 = mockTaskRaw({ id: 't1', text1: 'task one', num1: 1 })
    const task2 = mockTaskRaw({ id: 't2', text1: 'task two' })
    const task3 = mockTaskRaw({ id: 't3', text1: 'task three' })
    await adapter.batch([
      ['create', 'tasks', task1],
      ['create', 'tasks', task2],
      ['create', 'tasks', task3],
    ])

    const proj1 = mockProjectRaw({ id: 'p1', text1: 'project one', num1: 10 })
    const proj2 = mockProjectRaw({ id: 'p2', text1: 'project two' })
    await adapter.batch([
      ['create', 'projects', proj1],
      ['create', 'projects', proj2],
    ])

    // Mixed batch: creates + updates + markAsDeleted + destroyPermanently across 3 tables
    task1.num1 = 999 // modify for update
    proj1.num1 = 888 // modify for update
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 't4', text1: 'task four' })],
      ['update', 'tasks', task1],
      ['markAsDeleted', 'tasks', 't2'],
      ['destroyPermanently', 'tasks', 't3'],
      ['create', 'projects', mockProjectRaw({ id: 'p3', text1: 'project three' })],
      ['update', 'projects', proj1],
      ['markAsDeleted', 'projects', 'p2'],
      ['create', 'tag_assignments', mockTagAssignmentRaw({ id: 'ta1', task_id: 't1' })],
      ['destroyPermanently', 'tag_assignments', 'ta1'], // create and destroy in same batch
    ])

    // Verify tasks: t1 and t4 present; t2 marked deleted; t3 destroyed
    expect(await adapter.query(taskQuery())).toHaveLength(2)
    expect(await adapter.find('tasks', 't1')).not.toBeNull()
    expect(await adapter.find('tasks', 't4')).not.toBeNull()
    expect(await adapter.find('tasks', 't3')).toBeNull() // destroyPermanently → null

    // Verify projects: p1 and p3 present; p2 marked deleted
    expect(await adapter.query(projectQuery())).toHaveLength(2)
    expect(await adapter.find('projects', 'p1')).not.toBeNull()
    expect(await adapter.find('projects', 'p3')).not.toBeNull()

    // Verify tag_assignments: ta1 destroyed
    expect(await adapter.find('tag_assignments', 'ta1')).toBeNull()

    // Verify deleted records (markAsDeleted goes to deleted records)
    expect(await adapter.getDeletedRecords('tasks')).toContain('t2')
    expect(await adapter.getDeletedRecords('projects')).toContain('p2')
  })
  // B5: Batch rollback leaves the JS-side ID cache consistent
  it('batch rollback leaves JS-side ID cache consistent', async (adapter, AdapterClass) => {
    // Create a record first
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1' })]])
    expect(await adapter.query(taskQuery())).toHaveLength(1)

    // Attempt a failing batch that would create t2 (duplicate)
    await expectToRejectWithMessage(
      adapter.batch([
        ['create', 'tasks', mockTaskRaw({ id: 't2' })],
        ['create', 'tasks', mockTaskRaw({ id: 't2' })], // duplicate — causes rollback
      ]),
      isSQLiteAdapter(adapter, AdapterClass)
        ? /UNIQUE constraint failed: tasks.id/
        : /Duplicate key for property id: t2/,
    )

    // After rollback, `find` on t2 should return null (not a cached ID)
    if (AdapterClass.name !== 'LokiJSAdapter') {
      // Loki is not transactional, so t2 may exist
      const found = await adapter.find('tasks', 't2')
      expect(found).toBeNull()

      // t1 should still be queryable, and count should be exactly 1
      expect(await adapter.query(taskQuery())).toHaveLength(1)
    }
  })
  // B7: markAsDeleted at scale → getDeletedRecords → destroyDeletedRecords
  it('full sync-deletion loop at scale', async (adapter) => {
    // Create 100 records
    const records = Array.from({ length: 100 }, (_, i) =>
      mockTaskRaw({ id: `t${i}`, text1: `task ${i}` }),
    )
    await adapter.batch(records.map((r) => ['create', 'tasks', r]))
    expect(await adapter.query(taskQuery())).toHaveLength(100)

    // Mark all as deleted
    await adapter.batch(records.map((r) => ['markAsDeleted', 'tasks', r.id]))
    expect(await adapter.query(taskQuery())).toHaveLength(0)

    // Get deleted records
    const deleted = await adapter.getDeletedRecords('tasks')
    expect(deleted).toHaveLength(100)

    // Destroy deleted records
    await adapter.destroyDeletedRecords('tasks', deleted)
    expect(await adapter.getDeletedRecords('tasks')).toHaveLength(0)
    expect(await adapter.query(taskQuery())).toHaveLength(0)

    // Verify records are truly gone after reopen
    const reopened = await adapter.testClone()
    expect(await reopened.query(taskQuery())).toHaveLength(0)
    expect(await reopened.getDeletedRecords('tasks')).toHaveLength(0)
  })
  // B8: Empty batch and no-op entries succeed and change nothing
  it('empty batch and no-op batch succeed', async (adapter) => {
    // Seed
    const t1 = mockTaskRaw({ id: 't1' })
    await adapter.batch([['create', 'tasks', t1]])
    expect(await adapter.query(taskQuery())).toHaveLength(1)

    // Empty batch
    await adapter.batch([])
    expect(await adapter.query(taskQuery())).toHaveLength(1)

    // No-op batch (update a record to the same values)
    await adapter.batch([['update', 'tasks', t1]])
    expect(await adapter.query(taskQuery())).toHaveLength(1)

    // Verify still works after reopen
    const reopened = await adapter.testClone()
    expect(await reopened.query(taskQuery())).toHaveLength(1)
  })
  it('batches are transactional', async (adapter, AdapterClass) => {
    // sanity check
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1' })]])
    expect(await adapter.query(taskQuery())).toEqual(['t1'])

    await expectToRejectWithMessage(
      adapter.batch([
        ['create', 'tasks', mockTaskRaw({ id: 't2' })],
        ['create', 'tasks', mockTaskRaw({ id: 't2' })], // duplicate
      ]),
      isSQLiteAdapter(adapter, AdapterClass)
        ? /UNIQUE constraint failed: tasks.id/
        : /Duplicate key for property id: t2/,
    )
    if (AdapterClass.name !== 'LokiJSAdapter') {
      // Regrettably, Loki is not transactional
      expect(await adapter.query(taskQuery())).toEqual(['t1'])
    }
  })
  it('can run sync-like flow', async (adapter) => {
    const queryAll = () => adapter.query(taskQuery())

    const m1 = mockTaskRaw({ id: 't1', text1: 'bar1', order: 1 })
    const m2 = mockTaskRaw({ id: 't2', text1: 'bar2', order: 2 })
    const m3 = mockTaskRaw({ id: 't3', text1: 'bar3', order: 3 })

    await adapter.batch([
      ['create', 'tasks', m1],
      ['create', 'tasks', m2],
      ['create', 'tasks', m3],
      ['create', 'tasks', mockTaskRaw({ id: 't4', text1: 'bar4' })],
      ['markAsDeleted', 'tasks', m1.id],
      ['markAsDeleted', 'tasks', m3.id],
    ])

    // pull server changes - server wants us to delete some records
    await adapter.batch([
      ['destroyPermanently', 'tasks', m1.id],
      ['destroyPermanently', 'tasks', m2.id],
    ])
    expect(await queryAll()).toHaveLength(1)

    // push local changes
    const toDelete = await adapter.getDeletedRecords('tasks')
    expect(toDelete).toEqual(['t3'])
    await adapter.destroyDeletedRecords('tasks', toDelete)

    expect(await adapter.getDeletedRecords('tasks')).toHaveLength(0)
    expect(await queryAll()).toHaveLength(1)
  })
  it(`can unsafely load from sync JSON`, async (adapter, AdapterClass, _extraAdapterOptions) => {
    if (!(
      isSQLiteAdapter(adapter, AdapterClass) &&
      adapter.underlyingAdapter._dispatcherType !== 'asynchronous'
    )) {
      await expectToRejectWithMessage(
        adapter.unsafeLoadFromSync(0),
        'unsafeLoadFromSync unavailable',
      )
      return
    }

    const loadFromSync = async (json) => {
      const id = Math.round(Math.random() * 1000 * 1000 * 1000)
      await adapter.provideSyncJson(id, JSON.stringify(json))
      return adapter.unsafeLoadFromSync(id)
    }

    await loadFromSync({ changes: {} })
    expect(
      await loadFromSync({
        changes: { sync_tests: { created: [], updated: [], deleted: [] } },
        timestamp: 1000,
      }),
    ).toEqual({ timestamp: 1000 })

    const query = modelQuery(MockSyncTestRecord).serialize()
    expect(await adapter.unsafeQueryRaw(query)).toHaveLength(0)

    const { expectedSanitizations } = require('../../RawRecord/__tests__/helpers')
    await loadFromSync({
      changes: {
        sync_tests: {
          updated: [
            { id: 't1' },
            {
              id: 't2',
              str: 'ab',
              _changed: 'abc',
              _status: 'updated',
              this_column_does_not_exist: 'blaaagh',
            },
            { id: 't3', str: 'hy', strN: 'true', num: 3.141592137, bool: null, boolN: false },
            { id: 't4', num: 1623666158603 },
          ],
          created: expectedSanitizations.map(({ value }, i) => ({
            // NOTE: Intentionally in wrong order
            num: value,
            str: value,
            boolN: value,
            id: `x${i}`,
            strN: value,
            numN: value,
            bool: value,
          })),
        },
        tasks: {
          created: [{ id: 't1', text1: 'hello' }],
        },
        this_table_does_not_exist: {
          created: [],
        },
      },
    })
    const d = { _status: 'synced', _changed: '' }
    const sqlBool = (value) => {
      if (value === true) {
        return 1
      } else if (value === false) {
        return 0
      }
      return value
    }
    expect(await adapter.unsafeQueryRaw(query)).toEqual([
      { id: 't1', ...d, str: '', strN: null, num: 0, numN: null, bool: 0, boolN: null },
      { id: 't2', ...d, str: 'ab', strN: null, num: 0, numN: null, bool: 0, boolN: null },
      { id: 't3', ...d, str: 'hy', strN: 'true', num: 3.141592137, numN: null, bool: 0, boolN: 0 },
      { id: 't4', ...d, str: '', strN: null, num: 1623666158603, numN: null, bool: 0, boolN: null },
      ...expectedSanitizations.map((values, i) => ({
        id: `x${i}`,
        _status: 'synced',
        _changed: '',
        str: values.string[0],
        strN: values.string[1],
        num: values.number[0],
        numN: values.number[1],
        bool: sqlBool(values.boolean[0]),
        boolN: sqlBool(values.boolean[1]),
      })),
    ])
    expect(await adapter.query(taskQuery())).toEqual([
      mockTaskRaw({ id: 't1', text1: 'hello', _status: 'synced' }),
    ])
    await expectToRejectWithMessage(
      loadFromSync({ changes: { tasks: { deleted: ['t1', 't2'] } } }),
      'expected deleted field to be empty',
    )
    await expectToRejectWithMessage(
      loadFromSync({ changes: { tasks: { wat: [] } } }),
      'bad changeset field',
    )

    // A record without a string id is rejected, and the whole load rolls back.
    // Covers the first record (no earlier id to reuse) and a later one (an earlier
    // record's id must not leak into it).
    const rowsBefore = await adapter.unsafeQueryRaw(query)
    const missingIdChangesets = [
      { created: [{ str: 'no id' }] },
      { created: [{ id: 'y1', str: 'has id' }, { str: 'no id' }] },
      { created: [{ id: 'y2' }, { id: 42 }] },
      { created: [{ id: null }] },
      { updated: [{ id: 'y3', str: 'has id' }, { str: 'no id' }] },
    ]
    for (const changeSet of missingIdChangesets) {
      await expectToRejectWithMessage(
        loadFromSync({ changes: { sync_tests: changeSet } }),
        'expected sync record id to be a string',
      )
      expect(await adapter.unsafeQueryRaw(query)).toEqual(rowsBefore)
    }

    // A record that isn't an object fails with the same error on every adapter
    const nonObjectChangesets = [
      { created: [null] },
      { created: [{ id: 'y6' }, 'y7'] },
      { created: [42] },
      { updated: [[]] },
    ]
    for (const changeSet of nonObjectChangesets) {
      await expectToRejectWithMessage(
        loadFromSync({ changes: { sync_tests: changeSet } }),
        'expected sync record to be an object',
      )
      expect(await adapter.unsafeQueryRaw(query)).toEqual(rowsBefore)
    }

    // With a duplicate `id` key the last one wins, as JSON.parse does on web.
    const loadRawSyncJson = async (json) => {
      const id = Math.round(Math.random() * 1000 * 1000 * 1000)
      await adapter.provideSyncJson(id, json)
      return adapter.unsafeLoadFromSync(id)
    }
    await expectToRejectWithMessage(
      loadRawSyncJson('{"changes":{"sync_tests":{"created":[{"id":"y4","id":42}]}}}'),
      'expected sync record id to be a string',
    )
    expect(await adapter.unsafeQueryRaw(query)).toEqual(rowsBefore)
    await loadRawSyncJson('{"changes":{"sync_tests":{"created":[{"id":42,"id":"y5"}]}}}')
    expect((await adapter.unsafeQueryRaw(query)).map(({ id }) => id)).toEqual([
      ...rowsBefore.map(({ id }) => id),
      'y5',
    ])
  })
  it(`can return residual JSON from sync JSON`, async (adapter, AdapterClass, _extraAdapterOptions) => {
    if (!(
      isSQLiteAdapter(adapter, AdapterClass) &&
      adapter.underlyingAdapter._dispatcherType !== 'asynchronous'
    )) {
      await expectToRejectWithMessage(
        adapter.unsafeLoadFromSync(0),
        'unsafeLoadFromSync unavailable',
      )
      return
    }

    const check = async (obj) => {
      const id = Math.round(Math.random() * 1000 * 1000 * 1000)
      await adapter.provideSyncJson(id, JSON.stringify({ changes: {}, ...obj }))
      const result = await adapter.unsafeLoadFromSync(id)
      expect(result).toEqual({ ...obj })
    }

    await check({})
    await check({ foo: 'bar', num: 0, num1: 1, float: 3.14, nul: null, yes: true, no: false })
    await check({ timestamp: 1623666158603 })
    await check({ messages: ['foo', 'bar', 'baz'] })
    await check({ foo: { bar: [1, 2, 3], baz: 'blah' } })
    await check({ naughty: 'foo{\nbar\0' })
    await check({ _naughty: { '_naughty\n{\0': 'yes' } })
  })
  it(`destroys provided jsons after being used`, async (adapter, AdapterClass, _extraAdapterOptions) => {
    if (!(
      isSQLiteAdapter(adapter, AdapterClass) &&
      adapter.underlyingAdapter._dispatcherType !== 'asynchronous'
    )) {
      await expectToRejectWithMessage(
        adapter.provideSyncJson(0, '{}'),
        'provideSyncJson unavailable',
      )
      return
    }

    await adapter.provideSyncJson(
      2137,
      JSON.stringify({ changes: { tasks: { created: [{ id: 't1' }] } } }),
    )

    await adapter.unsafeLoadFromSync(2137)
    expect(await adapter.unsafeQueryRaw(taskQuery())).toHaveLength(1)

    await expectToRejectWithMessage(
      adapter.unsafeLoadFromSync(2137),
      'Sync json 2137 does not exist',
    )
  })
  it('can unsafely reset database', async (adapter) => {
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1', text1: 'bar', order: 1 })]])
    await adapter.unsafeResetDatabase()
    await expect(await adapter.count(taskQuery())).toBe(0)

    // check that reset database still works
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't2', text1: 'baz', order: 2 })]])
    expect(await adapter.count(taskQuery())).toBe(1)
  })
  it('can vacuum, keeping the records', async (adapter) => {
    await adapter.batch([
      ['create', 'tasks', mockTaskRaw({ id: 't1', text1: 'bar', order: 1 })],
      ['create', 'tasks', mockTaskRaw({ id: 't2', text1: 'baz', order: 2 })],
    ])
    await adapter.setLocal('key', 'value')
    await adapter.batch([['destroyPermanently', 'tasks', 't2']])
    expect(await adapter.vacuum()).toBe(undefined)
    expect(await adapter.queryIds(taskQuery())).toEqual(['t1'])
    expect(await adapter.getLocal('key')).toBe('value')
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't3', text1: 'new', order: 3 })]])
    expect(await adapter.count(taskQuery())).toBe(2)
  })
  it('queues actions correctly', async (adapter) => {
    function queryable(promise) {
      let isSettled = false
      const result = promise.then(
        (value) => {
          isSettled = true
          return value
        },
        (e) => {
          isSettled = true
          throw e
        },
      )
      result.isSettled = () => isSettled
      return result
    }

    adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1', text1: 'foo', order: 1 })]])
    const find1Promise = queryable(adapter.find('tasks', 't1'))
    const find2Promise = queryable(adapter.find('tasks', 't2'))
    adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't2', text1: 'bar', order: 2 })]])
    const queryPromise = queryable(adapter.query(taskQuery()))
    const find2Promise2 = queryable(adapter.find('tasks', 't2'))

    await find2Promise2

    expect(find1Promise.isSettled()).toBe(true)
    expect(find2Promise.isSettled()).toBe(true)
    expect(queryPromise.isSettled()).toBe(true)
    expect(find2Promise2.isSettled()).toBe(true)
    expect(await find1Promise).toBe('t1')
    expect(await find2Promise).toBe(null)
    expect(await queryPromise).toEqual(['t1', 't2'])
    expect(await find2Promise2).toBe('t2')

    // unsafeResetDatabase is the only action in loki that's necessarily asynchronous even in sync mode
    const batchPromise = queryable(
      adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't3', text1: 'bar', order: 2 })]]),
    )
    adapter.unsafeResetDatabase()
    adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1', text1: 'bar', order: 2 })]])
    const queryPromise2 = adapter.query(taskQuery())

    expect(await queryPromise2).toEqual(['t1'])
    expect(batchPromise.isSettled()).toBe(true)
  })
  it('fails on bad queries, creates, updates, deletes', async (adapter) => {
    const badQuery = new Query({ modelClass: BadModel }, []).serialize()
    await expect(adapter.query(badQuery)).rejects.toBeInstanceOf(Error)
    await expect(adapter.count(badQuery)).rejects.toBeInstanceOf(Error)

    const record1 = new BadModel({ table: 'nonexisting' }, { id: 't1' })
    await expect(adapter.batch([['create', record1]])).rejects.toBeInstanceOf(Error)

    await expect(adapter.batch(['create', record1])).rejects.toBeInstanceOf(Error)

    // TODO: Fix slight inconsistencies between loki & sqlite
    // if (platform.isWeb) {
    // await expect(
    //   adapter.batch([['update', 'tasks', mockTaskRaw({ id: 'nonexists' })]]),
    // ).rejects.toBeInstanceOf(Error)

    // TODO: Mark as deleted?
  })
  it(`can unsafely execute raw commands`, async (adapter, AdapterClass) => {
    if (isSQLiteAdapter(adapter, AdapterClass)) {
      await adapter.unsafeExecute({
        sqls: [['insert into tasks (id, text1) values (?, ?)', ['rec1', 'bar']]],
      })
    } else {
      await adapter.unsafeExecute({
        loki: (loki) => {
          loki.getCollection('tasks').insert([{ id: 'rec1', text1: 'bar' }])
        },
      })
    }

    const record = await adapter.find('tasks', 'rec1')
    expect(record).toMatchObject({ id: 'rec1', text1: 'bar' })
  })
  it('supports LocalStorage', async (adapter) => {
    // non-existent fields return undefined
    expect(await adapter.getLocal('nonexisting')).toBeNull()

    // set
    await adapter.setLocal('test1', 'val1')
    expect(await adapter.getLocal('test1')).toBe('val1')

    // update
    await adapter.setLocal('test1', 'val2')
    expect(await adapter.getLocal('test1')).toBe('val2')

    // delete
    await adapter.removeLocal('test1')
    expect(await adapter.getLocal('test1')).toBeNull()

    // can be safely reassigned
    await adapter.setLocal('test1', 'val3')
    expect(await adapter.getLocal('test1')).toBe('val3')

    // can use keywords as keys
    // can be safely reassigned
    await adapter.setLocal('order', '3')
    expect(await adapter.getLocal('order')).toBe('3')

    // deleting already undefined is safe
    await adapter.removeLocal('nonexisting')
  })
  it('only supports strings as LocalStorage values', async (adapter) => {
    const expectError = (value) =>
      expectToRejectWithMessage(adapter.setLocal('test', value), 'must be a string')
    await expectError(0)
    await expectError(3.14)
    await expectError(true)
    await expectError(null)
    await expectError(NaN)
    await expectError([])
    await expectError({})
  })
  it('supports naughty strings in LocalStorage', async (adapter) => {
    // eslint-disable-next-line no-restricted-syntax
    for (const key of naughtyStrings) {
      // eslint-disable-next-line no-await-in-loop
      await adapter.setLocal(key, key)
      // eslint-disable-next-line no-await-in-loop
      expect(await adapter.getLocal(key)).toBe(key)
    }
  })
  it('does not fail on (weirdly named) table named that are SQLite keywords', async (adapter) => {
    await Promise.all(
      ['where', 'values', 'set', 'drop', 'update'].map(async (tableName) => {
        await adapter.batch([['create', tableName, { id: 'i1' }]])
        await adapter.batch([['update', tableName, { id: 'i1' }]])
        await adapter.batch([['markAsDeleted', tableName, 'i1']])
        await adapter.batch([['create', tableName, { id: 'i2' }]])
        await adapter.find(tableName, 'i2')
        await adapter.query(modelQuery({ table: tableName }))
        await adapter.count(modelQuery({ table: tableName }))
        await adapter.getDeletedRecords(tableName)
        await adapter.destroyDeletedRecords(tableName, ['i1'])
        await adapter.batch([['destroyPermanently', tableName, 'i2']])
        await adapter.getLocal(tableName)
        await adapter.setLocal(tableName, tableName)
        await adapter.removeLocal(tableName)
      }),
    )
  })
  it('fails quickly on non-existing table names', async (adapter) => {
    const table = 'does-not-exist'
    const msg = /table name '.*' does not exist/
    await expectToRejectWithMessage(adapter.find(table, 'i'), msg)
    await expectToRejectWithMessage(adapter.query(modelQuery({ table })), msg)
    await expectToRejectWithMessage(adapter.count(modelQuery({ table })), msg)
    await expectToRejectWithMessage(adapter.batch([['create', table, { id: 'i1' }]]), msg)
    await expectToRejectWithMessage(adapter.batch([['update', table, { id: 'i1' }]]), msg)
    await expectToRejectWithMessage(adapter.batch([['markAsDeleted', table, 'i1']]), msg)
    await expectToRejectWithMessage(adapter.batch([['destroyPermanently', table, 'i2']]), msg)
    await expectToRejectWithMessage(adapter.getDeletedRecords(table), msg)
    await expectToRejectWithMessage(adapter.destroyDeletedRecords(table, []), msg)
  })
  it('migrates database between versions', async (_adapter, AdapterClass, extraAdapterOptions) => {
    // launch app in one version
    const taskColumnsV3 = [{ name: 'num1', type: 'number' }]
    const projectColumnsV3 = [{ name: 'text1', type: 'string' }]
    const testSchemaV3 = appSchema({
      version: 3,
      tables: [
        tableSchema({ name: 'tasks', columns: taskColumnsV3 }),
        tableSchema({ name: 'projects', columns: projectColumnsV3 }),
      ],
    })

    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: testSchemaV3,
        migrations: schemaMigrations({ migrations: [{ toVersion: 3, steps: [] }] }),
        ...extraAdapterOptions,
      }),
    )

    // add data
    await adapter.batch([
      ['create', 'tasks', { id: 't1', num1: 10 }],
      ['create', 'tasks', { id: 't2', num1: 20 }],
    ])

    // can't add to tables that don't exist yet
    await expect(
      adapter.batch([['create', 'tag_assignments', { id: 'tt1', text1: 'hello' }]]),
    ).rejects.toBeInstanceOf(Error)

    // migrate to new version
    const taskColumnsV5 = [
      { name: 'test_string', type: 'string' },
      { name: 'test_string_optional', type: 'string', isOptional: true },
      { name: 'test_number', type: 'number' },
      { name: 'test_number_optional', type: 'number', isOptional: true },
      { name: 'test_boolean', type: 'boolean' },
      { name: 'test_boolean_optional', type: 'boolean', isOptional: true },
    ]
    const projectColumnsV5 = [{ name: 'text2', type: 'string', isIndexed: true }]
    const tagAssignmentSchema = {
      name: 'tag_assignments',
      columns: [{ name: 'text1', type: 'string' }],
    }

    const testSchemaV5 = appSchema({
      version: 5,
      tables: [
        tableSchema({
          name: 'tasks',
          columns: [...taskColumnsV3, ...taskColumnsV5],
        }),
        tableSchema({
          name: 'projects',
          columns: [...projectColumnsV3, ...projectColumnsV5],
        }),
        tableSchema(tagAssignmentSchema),
      ],
    })
    const migrationsV5 = schemaMigrations({
      migrations: [
        {
          toVersion: 5,
          steps: [addColumns({ table: 'tasks', columns: taskColumnsV5 })],
        },
        {
          toVersion: 4,
          steps: [
            createTable(tagAssignmentSchema),
            addColumns({ table: 'projects', columns: projectColumnsV5 }),
          ],
        },
        {
          toVersion: 3,
          steps: [
            createTable({
              name: 'will_not_be_created',
              columns: [{ name: 'num1', type: 'number' }],
            }),
          ],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV5,
      migrations: migrationsV5,
    })

    // check that the data is still there
    expect(await adapter.count(new Query({ modelClass: MockTask }, []))).toBe(2)

    // check if new columns were populated with appropriate default values
    const checkTaskColumn = (columnName, expectedValue) =>
      new Query({ modelClass: MockTask }, [Q.where(columnName, expectedValue)]).serialize()

    expect(await adapter.count(checkTaskColumn('test_string', ''))).toBe(2)
    expect(await adapter.count(checkTaskColumn('test_string_optional', null))).toBe(2)
    expect(await adapter.count(checkTaskColumn('test_number', 0))).toBe(2)
    expect(await adapter.count(checkTaskColumn('test_number_optional', null))).toBe(2)
    expect(await adapter.count(checkTaskColumn('test_boolean', false))).toBe(2)
    expect(await adapter.count(checkTaskColumn('test_boolean_optional', null))).toBe(2)

    // check I can use new table and columns
    await adapter.batch([
      ['create', 'tag_assignments', { id: 'tt2', text1: 'hello' }],
      ['create', 'projects', { id: 'p1', text1: 'hey', text2: 'foo' }],
      [
        'create',
        'tasks',
        { id: 't3', test_string: 'hey', test_number: 2, test_boolean_optional: true },
      ],
    ])

    // check that out-of-range migration was not executed
    await expect(
      adapter.batch([['create', 'will_not_be_created', { id: 'w1', text1: 'hello' }]]),
    ).rejects.toBeInstanceOf(Error)

    // make sure new fields actually work and that migrations won't be applied again
    adapter = await adapter.testClone()

    const p1 = await adapter.find('projects', 'p1')
    expect(p1.text2).toBe('foo')

    const t1 = await adapter.find('tasks', 't3')
    expect(t1.test_string).toBe('hey')
    expect(t1.test_number).toBe(2)
    expect(t1.test_boolean).toBe(false)

    const tt1 = await adapter.find('tag_assignments', 'tt2')
    expect(tt1.text1).toBe('hello')
  })
  it('destroys tables in migrations', async (_adapter, AdapterClass, extraAdapterOptions) => {
    const tasksSchema = { name: 'tasks', columns: [{ name: 'num1', type: 'number' }] }
    const projectsSchema = {
      name: 'projects',
      columns: [{ name: 'text1', type: 'string', isIndexed: true }],
    }
    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: appSchema({
          version: 3,
          tables: [tableSchema(tasksSchema), tableSchema(projectsSchema)],
        }),
        migrations: schemaMigrations({ migrations: [{ toVersion: 3, steps: [] }] }),
        ...extraAdapterOptions,
      }),
    )
    await adapter.batch([
      ['create', 'tasks', { id: 't1', num1: 10 }],
      ['create', 'projects', { id: 'p1', text1: 'a' }],
      ['create', 'projects', { id: 'p2', text1: 'b' }],
    ])
    expect(await adapter.count(projectQuery())).toBe(2)

    // destroy table
    const migrationsV4 = [{ toVersion: 4, steps: [destroyTable({ table: 'projects' })] }]
    adapter = await adapter.testClone({
      schema: appSchema({ version: 4, tables: [tableSchema(tasksSchema)] }),
      migrations: schemaMigrations({ migrations: migrationsV4 }),
    })
    expect(await adapter.count(taskQuery())).toBe(1)

    // create it again - it's empty
    adapter = await adapter.testClone({
      schema: appSchema({
        version: 5,
        tables: [tableSchema(tasksSchema), tableSchema(projectsSchema)],
      }),
      migrations: schemaMigrations({
        migrations: [...migrationsV4, { toVersion: 5, steps: [createTable(projectsSchema)] }],
      }),
    })
    expect(await adapter.count(projectQuery())).toBe(0)
    await adapter.batch([['create', 'projects', { id: 'p3', text1: 'c' }]])
    expect(await adapter.count(projectQuery(Q.where('text1', 'c')))).toBe(1)
    expect(await adapter.count(taskQuery())).toBe(1)
  })
  it(`can perform empty migrations (regression test)`, async (_adapter, AdapterClass, extraAdapterOptions) => {
    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: { ...testSchema, version: 1 },
        migrations: schemaMigrations({ migrations: [] }),
        ...extraAdapterOptions,
      }),
    )

    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 't1', text1: 'foo' })]])
    expect(await adapter.count(taskQuery())).toBe(1)

    // Perform an empty migration (no steps, just version bump)
    adapter = await adapter.testClone({
      schema: { ...testSchema, version: 2 },
      migrations: schemaMigrations({ migrations: [{ toVersion: 2, steps: [] }] }),
    })

    // check that migration worked, no data lost
    expect(await adapter.count(taskQuery())).toBe(1)
    expect((await adapter.find('tasks', 't1')).text1).toBe('foo')
  })
  it(`resets database when it's newer than app schema`, async (_adapter, AdapterClass, extraAdapterOptions) => {
    // launch newer version of the app
    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: { ...testSchema, version: 3 },
        migrations: schemaMigrations({ migrations: [{ toVersion: 3, steps: [] }] }),
        ...extraAdapterOptions,
      }),
    )

    await adapter.batch([['create', 'tasks', mockTaskRaw({})]])
    expect(await adapter.count(taskQuery())).toBe(1)

    // launch older version of the app
    adapter = await adapter.testClone({
      schema: { ...testSchema, version: 1 },
      migrations: schemaMigrations({ migrations: [] }),
    })

    expect(await adapter.count(taskQuery())).toBe(0)
    await adapter.batch([['create', 'tasks', mockTaskRaw({})]])
    expect(await adapter.count(taskQuery())).toBe(1)
  })
  it('resets database when there are no available migrations', async (_adapter, AdapterClass, extraAdapterOptions) => {
    // launch older version of the app
    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: { ...testSchema, version: 1 },
        migrations: schemaMigrations({ migrations: [] }),
        ...extraAdapterOptions,
      }),
    )

    await adapter.batch([['create', 'tasks', mockTaskRaw({})]])
    expect(await adapter.count(taskQuery())).toBe(1)

    // launch newer version of the app, without migrations available
    adapter = await adapter.testClone({
      schema: { ...testSchema, version: 3 },
      migrations: schemaMigrations({ migrations: [{ toVersion: 3, steps: [] }] }),
    })

    expect(await adapter.count(taskQuery())).toBe(0)
    await adapter.batch([['create', 'tasks', mockTaskRaw({})]])
    expect(await adapter.count(taskQuery())).toBe(1)
  })
  it('errors when migration fails', async (_adapter, AdapterClass, extraAdapterOptions) => {
    // launch older version of the app
    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: { ...testSchema, version: 1 },
        migrations: schemaMigrations({ migrations: [] }),
        ...extraAdapterOptions,
      }),
    )

    await adapter.batch([['create', 'tasks', mockTaskRaw({})]])
    expect(await adapter.count(taskQuery())).toBe(1)
    // launch newer version of the app with a migration that will fail
    const adapterPromise = adapter.testClone({
      schema: { ...testSchema, version: 2 },
      migrations: schemaMigrations({
        migrations: [
          {
            toVersion: 2,
            steps: [
              // with SQLite, trying to create a duplicate table will fail, but Loki will just ignore it
              // so let's insert something that WILL fail
              AdapterClass.name === 'LokiJSAdapter'
                ? { type: 'bad_type' }
                : createTable({ name: 'tasks', columns: [] }),
            ],
          },
        ],
      }),
    })

    // TODO: Make the SQLite, LokiJS adapter behavior consistent
    //
    // .rejects.toThrow() (no args), not .rejects.toBeInstanceOf(Error): the SQLite branch's
    // rejection is whatever the underlying native driver throws unwrapped (e.g. better-sqlite3's
    // own SqliteError, which does `class SqliteError extends Error` in its own module). That
    // `extends Error` is only guaranteed to satisfy `instanceof Error` within the *same* module
    // realm -- if Jest's per-test-file VM sandboxing and this native addon's require() don't end
    // up sharing one, `instanceof` can spuriously fail despite the object being a completely
    // normal error. That's a real, observed flake on CI (Linux) for this exact assertion, not
    // reproducible locally, and unrelated to what this test is actually checking -- that a
    // failed migration rejects at all. toThrow() only checks for a thrown/rejected value (and
    // optionally a message), not prototype-chain identity, which is what this test actually cares
    // about.
    if (AdapterClass.name === 'LokiJSAdapter') {
      adapter = await adapterPromise
      await expect(adapter.count(taskQuery())).rejects.toThrow()
      await expect(adapter.batch([['create', 'tasks', mockTaskRaw({})]])).rejects.toThrow()
    } else {
      await expect(adapterPromise).rejects.toThrow()
    }
  })
  it('can actually save and read from file system', async (_adapter, AdapterClass, extraAdapterOptions, platform) => {
    if (AdapterClass.name === 'LokiJSAdapter') {
      // Loki is tested differently
      return
    }

    const fileName =
      platform === 'node'
        ? `.tmp/testDatabase-${Math.random()}.db`
        : `testDatabase-${Math.random()}.db`

    const adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        ...extraAdapterOptions,
        dbName: fileName,
        schema: { ...testSchema, version: 1 },
      }),
    )
    expect(adapter.dbName).toBe(fileName)

    // sanity check
    expect(await adapter.count(taskQuery())).toBe(0)
    await adapter.batch([['create', 'tasks', mockTaskRaw({})]])
    expect(await adapter.count(taskQuery())).toBe(1)

    // open second db
    const adapter2 = new DatabaseAdapterCompat(
      new AdapterClass({
        ...extraAdapterOptions,
        dbName: fileName,
        schema: { ...testSchema, version: 1 },
      }),
    )

    expect(await adapter2.count(taskQuery())).toBe(1)

    // reset
    await adapter2.unsafeResetDatabase()
    expect(await adapter2.count(taskQuery())).toBe(0)

    // the first connection sees the reset, and can still write
    // (a reset that deletes the file leaves it on the deleted file: stale reads, then
    // SQLITE_READONLY_DBMOVED -- or EBUSY on Windows; see #172)
    expect(await adapter.count(taskQuery())).toBe(0)
    await adapter.batch([['create', 'tasks', mockTaskRaw({ id: 'after_reset' })]])
    expect(await adapter.count(taskQuery())).toBe(1)
    expect(await adapter2.count(taskQuery())).toBe(1)

    // open third db
    const adapter3 = new DatabaseAdapterCompat(
      new AdapterClass({
        ...extraAdapterOptions,
        dbName: fileName,
        schema: { ...testSchema, version: 1 },
      }),
    )

    expect(await adapter3.count(taskQuery())).toBe(1)
  })
  matchTests.forEach((testCase) =>
    it(`[shared match test] ${testCase.name}`, async (adapter, AdapterClass) => {
      const perform = () => performMatchTest(adapter, testCase)
      const shouldSkip =
        (AdapterClass.name === 'LokiJSAdapter' && testCase.skipLoki) ||
        (isSQLiteAdapter(adapter, AdapterClass) && testCase.skipSqlite)
      if (shouldSkip) {
        await expect(perform()).rejects.toBeInstanceOf(Error)
      } else {
        await perform()
      }
    }),
  )
  joinTests.forEach((testCase) =>
    it(`[shared join test] ${testCase.name}`, async (adapter, AdapterClass) => {
      const perform = () => performJoinTest(adapter, testCase)
      const shouldSkip =
        (AdapterClass.name === 'LokiJSAdapter' && testCase.skipLoki) ||
        (isSQLiteAdapter(adapter, AdapterClass) && testCase.skipSqlite)
      if (shouldSkip) {
        await expect(perform()).rejects.toBeInstanceOf(Error)
      } else {
        await perform()
      }
    }),
  )
  it('[shared match test] can match strings from big-list-of-naughty-strings', async (adapter) => {
    // eslint-disable-next-line no-restricted-syntax
    for (const testCase of naughtyMatchTests) {
      // eslint-disable-next-line no-await-in-loop
      await performMatchTest(adapter, testCase)
    }
  })
  it('[shared match test] can match big-list-of-naughty-strings as Q.like patterns', async (adapter) => {
    // eslint-disable-next-line no-restricted-syntax
    for (const testCase of naughtyLikeMatchTests) {
      // eslint-disable-next-line no-await-in-loop
      await performMatchTest(adapter, testCase)
    }
  })
  it('can store and retrieve large numbers (regression test)', async (_adapter) => {
    // NOTE: matcher test didn't catch it because both insert and query has the same bug
    let adapter = _adapter
    const number = 1590485104033
    await adapter.batch([['create', 'tasks', { id: 'm1', num1: number }]])
    // launch app again
    adapter = await adapter.testClone()
    const record = await adapter.find('tasks', 'm1')
    expect(record.num1).toBe(number)
  })
  it('can store and retrieve naughty strings exactly', async (_adapter) => {
    let adapter = _adapter
    const indexedNaughtyStrings = naughtyStrings.map((string, i) => [`id${i}`, string])
    await adapter.batch(
      indexedNaughtyStrings.map(([id, string]) => ['create', 'tasks', { id, text1: string }]),
    )

    // launch app again
    adapter = await adapter.testClone()
    const allRecords = await adapter.query(taskQuery())

    indexedNaughtyStrings.forEach(([id, string]) => {
      const record = allRecords.find((model) => model.id === id)
      expect(!!record).toBe(true)
      expect(record.text1).toBe(string)
    })
  })
  it('can retrieve dbName', async (adapter, _, { dbName }) => {
    expect(adapter.dbName).toBe(dbName)
  })

  // M1: Three sequential hops v1→v2→v3→v4 in one launch
  it('migrates database through three sequential hops (v1→v2→v3→v4)', async (_adapter, AdapterClass, extraAdapterOptions) => {
    if (AdapterClass.name === 'LokiJSAdapter') {
      // LokiJS handles version bumps without steps
      return
    }

    // Start at v1
    const taskColumnsV1 = [{ name: 'text1', type: 'string' }]
    const testSchemaV1 = appSchema({
      version: 1,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV1 })],
    })

    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: testSchemaV1,
        migrations: schemaMigrations({ migrations: [] }),
        ...withTestDatabaseSuffix(extraAdapterOptions, 'sequential-migrations'),
        ...(AdapterClass.name === 'LokiJSAdapter'
          ? { useWebWorker: false, useIncrementalIndexedDB: false }
          : {}),
      }),
    )

    // Add some data at v1
    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'hello' }]])
    expect(await adapter.count(taskQuery())).toBe(1)

    // Migrate to v2 (add text2)
    const taskColumnsV2 = [...taskColumnsV1, { name: 'text2', type: 'string' }]
    const testSchemaV2 = appSchema({
      version: 2,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV2 })],
    })
    const migrationsV2 = schemaMigrations({
      migrations: [
        {
          toVersion: 2,
          steps: [addColumns({ table: 'tasks', columns: [{ name: 'text2', type: 'string' }] })],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV2,
      migrations: migrationsV2,
    })

    // Data preserved, text2 has default
    expect(await adapter.count(taskQuery())).toBe(1)
    const t1 = await adapter.find('tasks', 't1')
    expect(t1.text2).toBe('')

    // Migrate to v3 (add bool1)
    const taskColumnsV3 = [...taskColumnsV2, { name: 'bool1', type: 'boolean' }]
    const testSchemaV3 = appSchema({
      version: 3,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV3 })],
    })
    const migrationsV3 = schemaMigrations({
      migrations: [
        {
          toVersion: 3,
          steps: [addColumns({ table: 'tasks', columns: [{ name: 'bool1', type: 'boolean' }] })],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV3,
      migrations: migrationsV3,
    })

    expect(await adapter.count(taskQuery())).toBe(1)
    const t1v3 = await adapter.find('tasks', 't1')
    expect(t1v3.bool1).toBe(false)

    // Migrate to v4 (add order)
    const taskColumnsV4 = [...taskColumnsV3, { name: 'order', type: 'number' }]
    const testSchemaV4 = appSchema({
      version: 4,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV4 })],
    })
    const migrationsV4 = schemaMigrations({
      migrations: [
        {
          toVersion: 4,
          steps: [addColumns({ table: 'tasks', columns: [{ name: 'order', type: 'number' }] })],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV4,
      migrations: migrationsV4,
    })

    // Data preserved through all hops
    expect(await adapter.count(taskQuery())).toBe(1)
    const t1v4 = await adapter.find('tasks', 't1')
    expect(t1v4.order).toBe(0) // default for number column
  })

  // M2: Sequential hops stepping one version at a time across reopen
  it('migrates database through sequential hops, stepping one version at a time across reopen', async (_adapter, AdapterClass, extraAdapterOptions) => {
    // Start at v1
    const taskColumnsV1 = [{ name: 'text1', type: 'string' }]
    const testSchemaV1 = appSchema({
      version: 1,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV1 })],
    })

    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: testSchemaV1,
        migrations: schemaMigrations({ migrations: [] }),
        ...withTestDatabaseSuffix(extraAdapterOptions, 'reopen-migrations'),
        ...(AdapterClass.name === 'LokiJSAdapter'
          ? { useWebWorker: false, useIncrementalIndexedDB: false }
          : {}),
      }),
    )

    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'hello' }]])

    // Step 1: v1 → v2
    const taskColumnsV2 = [...taskColumnsV1, { name: 'text2', type: 'string' }]
    const testSchemaV2 = appSchema({
      version: 2,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV2 })],
    })
    const migrationsV2 = schemaMigrations({
      migrations: [
        {
          toVersion: 2,
          steps: [addColumns({ table: 'tasks', columns: [{ name: 'text2', type: 'string' }] })],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV2,
      migrations: migrationsV2,
    })
    expect((await adapter.find('tasks', 't1')).text2).toBe('')

    // Step 2: v2 → v3
    const taskColumnsV3 = [...taskColumnsV2, { name: 'bool1', type: 'boolean' }]
    const testSchemaV3 = appSchema({
      version: 3,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV3 })],
    })
    const migrationsV3 = schemaMigrations({
      migrations: [
        {
          toVersion: 3,
          steps: [addColumns({ table: 'tasks', columns: [{ name: 'bool1', type: 'boolean' }] })],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV3,
      migrations: migrationsV3,
    })
    expect((await adapter.find('tasks', 't1')).bool1).toBe(false)

    // Step 3: v3 → v4
    const taskColumnsV4 = [...taskColumnsV3, { name: 'order', type: 'number' }]
    const testSchemaV4 = appSchema({
      version: 4,
      tables: [tableSchema({ name: 'tasks', columns: taskColumnsV4 })],
    })
    const migrationsV4 = schemaMigrations({
      migrations: [
        {
          toVersion: 4,
          steps: [addColumns({ table: 'tasks', columns: [{ name: 'order', type: 'number' }] })],
        },
      ],
    })
    adapter = await adapter.testClone({
      schema: testSchemaV4,
      migrations: migrationsV4,
    })
    expect((await adapter.find('tasks', 't1')).order).toBe(0)
  })

  // M6: createTable in a migration, then write to and query the new table, then reopen
  it('createTable in migration, then write/query, then reopen', async (_adapter, AdapterClass, extraAdapterOptions) => {
    if (AdapterClass.name === 'LokiJSAdapter') {
      // LokiJS doesn't support querying projects via MockProject
      return
    }

    // Start at v1 with only tasks
    const testSchemaV1 = appSchema({
      version: 1,
      tables: [tableSchema({ name: 'tasks', columns: [{ name: 'text1', type: 'string' }] })],
    })

    let adapter = new DatabaseAdapterCompat(
      new AdapterClass({
        schema: testSchemaV1,
        migrations: schemaMigrations({ migrations: [] }),
        ...withTestDatabaseSuffix(extraAdapterOptions, 'create-table-migration'),
      }),
    )

    await adapter.batch([['create', 'tasks', { id: 't1', text1: 'hello' }]])

    // Migrate: add projects table
    const testSchemaV2 = appSchema({
      version: 2,
      tables: [
        tableSchema({ name: 'tasks', columns: [{ name: 'text1', type: 'string' }] }),
        tableSchema({ name: 'projects', columns: [{ name: 'title', type: 'string' }] }),
      ],
    })
    const migrationsV2 = schemaMigrations({
      migrations: [
        {
          toVersion: 2,
          steps: [createTable({ name: 'projects', columns: [{ name: 'title', type: 'string' }] })],
        },
      ],
    })

    adapter = await adapter.testClone({
      schema: testSchemaV2,
      migrations: migrationsV2,
    })

    // Write to new table
    await adapter.batch([['create', 'projects', mockProjectRaw({ id: 'p1', title: 'My Project' })]])

    // Query it
    const projects = await adapter.query(projectQuery())
    expect(projects).toHaveLength(1)

    // Reopen and query again
    adapter = await adapter.testClone()
    const projectsReopened = await adapter.query(projectQuery())
    expect(projectsReopened).toHaveLength(1)
  })

  return commonTests
}
