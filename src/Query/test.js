import { mockDatabase } from '../__tests__/testModels'

import Model from '../Model'
import * as Q from '../QueryDescription'

import Query from './index'

// TODO: Standardize these mocks (same as in sqlite encodeQuery, query test)

class MockTask extends Model {
  static table = 'mock_tasks'

  static associations = {
    projects: { type: 'belongs_to', key: 'project_id' },
    tag_assignments: { type: 'has_many', foreignKey: 'task_id' },
    fake1: { type: 'has_many', foreignKey: 'task_id' },
  }
}

class MockProject extends Model {
  static table = 'projects'

  static associations = {
    teams: { type: 'belongs_to', key: 'team_id' },
    fake1: { type: 'belongs_to', key: 'team_id' },
  }
}

const mockCollection = Object.freeze({
  modelClass: MockTask,
  db: { get: (table) => (table === 'projects' ? { modelClass: MockProject } : undefined) },
})

describe('Query', () => {
  describe('description properties', () => {
    it('returns tables correctly for simple queries', () => {
      const query = new Query(mockCollection, [Q.where('id', 'abcdef')])
      expect(query.table).toBe('mock_tasks')
      expect(query.secondaryTables).toEqual([])
      expect(query.allTables).toEqual(['mock_tasks'])
    })
    it('returns tables correctly for complex queries', () => {
      const query = new Query(mockCollection, [
        Q.where('id', 'abcdef'),
        Q.on('projects', 'team_id', 'abcdef'),
      ])
      expect(query.table).toBe('mock_tasks')
      expect(query.secondaryTables).toEqual(['projects'])
      expect(query.allTables).toEqual(['mock_tasks', 'projects'])
    })
    it('returns associations correctly for simple queries', () => {
      const query = new Query(mockCollection, [Q.where('id', 'abcdef')])
      expect(query.associations).toEqual([])
    })
    it('returns associations correctly for more complex queries', () => {
      const query = new Query(mockCollection, [
        Q.on('projects', 'team_id', 'abcdef'),
        Q.where('left_column', 'right_value'),
        Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
      ])
      expect(query.secondaryTables).toEqual(['projects', 'tag_assignments'])
      expect(query.associations).toEqual([
        { from: 'mock_tasks', to: 'projects', info: { type: 'belongs_to', key: 'project_id' } },
        {
          from: 'mock_tasks',
          to: 'tag_assignments',
          info: { type: 'has_many', foreignKey: 'task_id' },
        },
      ])
    })
    it('returns associations correctly for explicit joins', () => {
      const query = new Query(mockCollection, [
        Q.experimentalJoinTables(['projects']),
        Q.experimentalNestedJoin('projects', 'teams'),
        Q.on('projects', Q.on('teams', 'foo', 'bar')),
      ])
      expect(query.secondaryTables).toEqual(['projects', 'teams'])
      expect(query.associations).toEqual([
        { from: 'mock_tasks', to: 'projects', info: { type: 'belongs_to', key: 'project_id' } },
        { from: 'projects', to: 'teams', info: { type: 'belongs_to', key: 'team_id' } },
      ])
    })
    it(`throws an error on incorrect associations`, () => {
      expect(
        () => new Query(mockCollection, [Q.experimentalJoinTables(['blaublams'])]).associations,
      ).toThrow(
        `Query on 'mock_tasks' joins with 'blaublams', but MockTask does not have associations={} defined for 'blaublams'`,
      )
      expect(
        () =>
          new Query(mockCollection, [Q.experimentalNestedJoin('blaublams', 'flaflas')])
            .associations,
      ).toThrow(
        `Query on 'mock_tasks' has a nested join with 'blaublams', but collection for 'blaublams' cannot be found`,
      )
      expect(
        () =>
          new Query(mockCollection, [Q.experimentalNestedJoin('projects', 'flaflas')]).associations,
      ).toThrow(
        `Query on 'mock_tasks' has a nested join from 'projects' to 'flaflas', but MockProject does not have associations={} defined for 'flaflas'`,
      )
    })
  })
  describe('Query.extend()', () => {
    it('can return extended query', () => {
      const query = new Query(mockCollection, [
        Q.on('projects', 'team_id', 'abcdef'),
        Q.where('left_column', 'right_value'),
      ])
      const extendedQuery = query.extend(
        Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
        Q.where('id', 'abcdef'),
      )
      const expectedQuery = new Query(mockCollection, [
        Q.on('projects', 'team_id', 'abcdef'),
        Q.where('left_column', 'right_value'),
        Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
        Q.where('id', 'abcdef'),
      ])
      expect(extendedQuery.collection).toBe(expectedQuery.collection)
      expect(extendedQuery.modelClass).toBe(expectedQuery.modelClass)
      expect(extendedQuery.description).toEqual(expectedQuery.description)
      expect(extendedQuery.secondaryTables).toEqual(expectedQuery.secondaryTables)
      expect(extendedQuery.associations).toEqual(expectedQuery.associations)
      expect(extendedQuery._rawDescription).toEqual(expectedQuery._rawDescription)
    })
    it('can return extended query for sortBy, take and skip', () => {
      const query = new Query(mockCollection, [
        Q.sortBy('sortable', Q.desc),
        Q.skip(60),
        Q.take(20),
      ])
      const extendedQuery = query.extend(Q.sortBy('sortable2'), Q.skip(40), Q.take(10))
      const expectedQuery = new Query(mockCollection, [
        Q.sortBy('sortable', Q.desc),
        Q.sortBy('sortable2', Q.asc),
        Q.skip(40),
        Q.take(10),
      ])
      expect(extendedQuery.serialize()).toEqual(expectedQuery.serialize())
      expect(extendedQuery._rawDescription).toEqual(expectedQuery._rawDescription)
    })
    it('can return extended query and leave take and skip clauses intact', () => {
      const query = new Query(mockCollection, [
        Q.sortBy('sortable', Q.desc),
        Q.skip(60),
        Q.take(20),
      ])
      const extendedQuery = query.extend(Q.sortBy('sortable2'))
      const expectedQuery = new Query(mockCollection, [
        Q.sortBy('sortable', Q.desc),
        Q.sortBy('sortable2', Q.asc),
        Q.skip(60),
        Q.take(20),
      ])
      expect(extendedQuery.serialize()).toEqual(expectedQuery.serialize())
      expect(extendedQuery._rawDescription).toEqual(expectedQuery._rawDescription)
    })
    it(`can extend query for join tables`, () => {
      const query = new Query(mockCollection, [
        Q.experimentalJoinTables(['projects', 'tag_assignments']),
        Q.experimentalNestedJoin('projects', 'teams'),
      ])
      const extendedQuery = query.extend(
        Q.experimentalJoinTables(['projects', 'fake1']),
        Q.experimentalNestedJoin('projects', 'fake1'),
      )
      const expectedQuery = new Query(mockCollection, [
        Q.experimentalJoinTables(['projects', 'tag_assignments', 'fake1']),
        Q.experimentalNestedJoin('projects', 'teams'),
        Q.experimentalNestedJoin('projects', 'fake1'),
      ])
      expect(extendedQuery.serialize()).toEqual(expectedQuery.serialize())
    })
    it(`can extend query with unsafeLokiTransform`, () => {
      const fn = () => {}
      const query = new Query(mockCollection, [Q.unsafeLokiTransform(fn)])
      const extendedQuery = query.extend(Q.where('foo', 'bar'))
      const expectedQuery = new Query(mockCollection, [
        Q.unsafeLokiTransform(fn),
        Q.where('foo', 'bar'),
      ])
      expect(extendedQuery.serialize()).toEqual(expectedQuery.serialize())
    })
    it('can return double extended query', () => {
      const query = new Query(mockCollection, [Q.on('projects', 'team_id', 'abcdef')])
      const extendedQuery = query
        .extend(
          Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
          Q.where('left_column', 'right_value'),
        )
        .extend(Q.on('projects', 'team_id', 'abcdefg'), Q.where('id', 'abcdef'))
      const expectedQuery = new Query(mockCollection, [
        Q.on('projects', 'team_id', 'abcdef'),
        Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
        Q.where('left_column', 'right_value'),
        Q.on('projects', 'team_id', 'abcdefg'),
        Q.where('id', 'abcdef'),
      ])
      expect(extendedQuery.collection).toBe(expectedQuery.collection)
      expect(extendedQuery.modelClass).toBe(expectedQuery.modelClass)
      expect(extendedQuery.description).toEqual(expectedQuery.description)
      expect(extendedQuery.secondaryTables).toEqual(expectedQuery.secondaryTables)
      expect(extendedQuery.associations).toEqual(expectedQuery.associations)
      expect(extendedQuery._rawDescription).toEqual(expectedQuery._rawDescription)
    })
    it(`cannot extend an unsafe SQL query`, () => {
      const query = new Query(mockCollection, [Q.unsafeSqlQuery('select * from tasks')])
      expect(() => query.extend()).toThrow('Cannot extend an unsafe SQL query')
    })
    it(`can pass array instead of a list`, () => {
      const query = new Query(mockCollection, [
        Q.on('projects', 'team_id', 'abcdef'),
        Q.where('left_column', 'right_value'),
      ])
      const clauses = [
        Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
        Q.where('id', 'abcdef'),
      ]
      expect(query.extend(clauses).serialize()).toEqual(query.extend(...clauses).serialize())
    })
  })
  it('can pipe query', () => {
    const query = new Query(mockCollection, [Q.on('projects', 'team_id', 'abcdef')])
    const identity = (a) => a
    expect(query.pipe(identity)).toBe(query)
    const wrap = (q) => ({ wrapped: q })
    expect(query.pipe(wrap).wrapped).toBe(query)
  })
  it('returns serializable version of Query', () => {
    const query = new Query(mockCollection, [
      Q.on('projects', 'team_id', 'abcdef'),
      Q.where('left_column', 'right_value'),
      Q.on('tag_assignments', 'tag_id', Q.oneOf(['a', 'b', 'c'])),
    ])
    expect(query.serialize()).toEqual({
      table: 'mock_tasks',
      description: query.description,
      associations: query.associations,
    })
  })
  describe('fetching', () => {
    it.skip(`can fetch query`, async () => {
      // no test here - Collection._fetchQuery is tested
    })
    it.skip(`can fetch count`, async () => {
      // no test here - Collection._fetchCount is tested
    })
    it(`is thenable`, async () => {
      const { database, tasks } = mockDatabase()
      const queryAll = new Query(tasks, [])
      const m1 = tasks.prepareCreate()
      const m2 = tasks.prepareCreate()
      await database.write(() => database.batch(m1, m2))
      expect(await queryAll).toEqual([m1, m2])
      expect(await queryAll.then((records) => records.length)).toBe(2)
    })
    it(`count is thenable`, async () => {
      const { database, tasks } = mockDatabase()
      const queryAll = new Query(tasks, [])
      await database.write(() => database.batch(tasks.prepareCreate(), tasks.prepareCreate()))
      expect(await queryAll.count).toEqual(2)
      expect(await queryAll.count.then((length) => length * 2)).toBe(4)
    })
  })

  describe('observation', () => {
    // NOTE: Sanity checks only. Concrete tests: observation/
    const waitFor = (database) =>
      // make sure we wait until end of DB queue without triggering query for
      // easy counting
      database.adapter.getLocal('nothing')

    const testQueryObservation = async (makeSubscribe) => {
      const { database, tasks } = mockDatabase()
      const adapterSpy = jest.spyOn(database.adapter.underlyingAdapter, 'query')
      const query = new Query(tasks, [])
      const observer = jest.fn()

      const unsubscribe = makeSubscribe(query, observer)
      await waitFor(database)
      expect(adapterSpy).toHaveBeenCalledTimes(1)
      expect(observer).toHaveBeenCalledTimes(1)
      expect(observer).toHaveBeenLastCalledWith([])

      const t1 = await database.write(() => tasks.create())
      await waitFor(database)
      expect(observer).toHaveBeenCalledTimes(2)
      expect(observer).toHaveBeenLastCalledWith([t1])

      // check if cached: a second subscriber is replayed the last emission
      // synchronously and does NOT trigger another adapter query — see
      // SharedSubscribable / KeyedSharedSubscribable
      const observer2 = jest.fn()
      const unsubscribe2 = makeSubscribe(query, observer2)
      expect(observer2).toHaveBeenCalledTimes(1)
      expect(observer2).toHaveBeenLastCalledWith([t1])
      expect(adapterSpy).toHaveBeenCalledTimes(1)

      unsubscribe()
      unsubscribe2()
    }

    it('can observe query', async () => {
      await testQueryObservation((query, subscriber) => {
        const subscription = query.observe().subscribe(subscriber)
        return () => subscription.unsubscribe()
      })
    })
    it('can subscribe to query', async () => {
      await testQueryObservation((query, subscriber) => query.experimentalSubscribe(subscriber))
    })
    it('can observe query with columns', async () => {
      await testQueryObservation((query, subscriber) => {
        const subscription = query.observeWithColumns(['name']).subscribe(subscriber)
        return () => subscription.unsubscribe()
      })
    })
    it('can subscribe to query with columns', async () => {
      await testQueryObservation((query, subscriber) =>
        query.experimentalSubscribeWithColumns(['name'], subscriber),
      )
    })
    it('shares one subscription between subscribers observing the same columns in a different order', async () => {
      const { database, tasks } = mockDatabase()
      const adapterSpy = jest.spyOn(database.adapter.underlyingAdapter, 'query')
      const query = new Query(tasks, [])

      const observer1 = jest.fn()
      const observer2 = jest.fn()
      const unsubscribe1 = query.experimentalSubscribeWithColumns(['name', 'position'], observer1)
      await waitFor(database)
      const unsubscribe2 = query.experimentalSubscribeWithColumns(['position', 'name'], observer2)

      expect(adapterSpy).toHaveBeenCalledTimes(1)
      expect(observer2).toHaveBeenCalledTimes(1)
      expect(observer2).toHaveBeenLastCalledWith([])

      const t1 = await database.write(() => tasks.create())
      await waitFor(database)
      // still just the one initial adapter query -- collection changes are
      // matched in-memory (see subscribeToSimpleQuery), not re-fetched
      expect(adapterSpy).toHaveBeenCalledTimes(1)
      expect(observer1).toHaveBeenLastCalledWith([t1])
      expect(observer2).toHaveBeenLastCalledWith([t1])

      unsubscribe1()
      unsubscribe2()
    })
    it('does not share a subscription between subscribers observing different columns', async () => {
      const { database, tasks } = mockDatabase()
      const adapterSpy = jest.spyOn(database.adapter.underlyingAdapter, 'query')
      const query = new Query(tasks, [])

      const unsubscribe1 = query.experimentalSubscribeWithColumns(['name'], jest.fn())
      await waitFor(database)
      const unsubscribe2 = query.experimentalSubscribeWithColumns(['position'], jest.fn())
      await waitFor(database)

      expect(adapterSpy).toHaveBeenCalledTimes(2)

      unsubscribe1()
      unsubscribe2()
    })

    const testCountObservation = async (makeSubscribe, isThrottled) => {
      const { database, tasks } = mockDatabase()
      const adapterSpy = jest.spyOn(database.adapter.underlyingAdapter, 'count')
      const query = new Query(tasks, [])
      const observer = jest.fn()

      const unsubscribe = makeSubscribe(query, observer)
      await waitFor(database)
      expect(adapterSpy).toHaveBeenCalledTimes(1)
      expect(observer).toHaveBeenCalledTimes(1)
      expect(observer).toHaveBeenLastCalledWith(0)

      if (isThrottled) {
        await new Promise((resolve) => {
          setTimeout(resolve, 300)
        })
      }

      await database.write(() => tasks.create())
      await waitFor(database)

      expect(adapterSpy).toHaveBeenCalledTimes(2)
      expect(observer).toHaveBeenCalledTimes(2)
      expect(observer).toHaveBeenLastCalledWith(1)

      // check if cached
      const observer2 = jest.fn()
      const unsubscribe2 = makeSubscribe(query, observer2)
      expect(observer2).toHaveBeenCalledTimes(1)
      expect(observer2).toHaveBeenLastCalledWith(1)
      expect(adapterSpy).toHaveBeenCalledTimes(2)

      unsubscribe()
      unsubscribe2()
    }

    it('can observe (throttled) count', async () => {
      await testCountObservation((query, subscriber) => {
        const subscription = query.observeCount(true).subscribe(subscriber)
        return () => subscription.unsubscribe()
      }, true)
    })
    it('can observe (unthrottled) count', async () => {
      await testCountObservation((query, subscriber) => {
        const subscription = query.observeCount(false).subscribe(subscriber)
        return () => subscription.unsubscribe()
      })
    })
    it('can subscribe to count', async () => {
      await testCountObservation((query, subscriber) =>
        query.experimentalSubscribeToCount(subscriber),
      )
    })
  })

  describe('mass delete', () => {
    const testMassDelete = async (methodName) => {
      const { database, tasks } = mockDatabase()
      const query = new Query(tasks, [Q.where('name', 'foo')])
      const queryAll = new Query(tasks, [])

      await database.write(() =>
        database.batch(
          tasks.prepareCreate((t) => {
            t.name = 'foo'
          }),
          tasks.prepareCreate((t) => {
            t.name = 'foo'
          }),
          tasks.prepareCreate((t) => {
            t.name = 'foo'
          }),
          tasks.prepareCreate(),
          tasks.prepareCreate(),
        ),
      )
      expect(await queryAll.fetchCount()).toBe(5)
      expect(await query.fetchCount()).toBe(3)

      const destroyMatchingSpy = jest.spyOn(database.adapter.underlyingAdapter, 'destroyMatching')
      const batchSpy = jest.spyOn(database.adapter.underlyingAdapter, 'batch')
      await database.write(() => query[methodName]())
      // regardless of how many records matched, this must be a single adapter.destroyMatching()
      // call (one native/engine-level operation) -- not a per-record adapter.batch(), which is
      // what made bulk deletes slow enough that people reached for unsafe raw SQL instead
      expect(destroyMatchingSpy).toHaveBeenCalledTimes(1)
      expect(batchSpy).not.toHaveBeenCalled()

      expect(await queryAll.fetchCount()).toBe(2)
      expect(await query.fetchCount()).toBe(0)
    }
    it('can mark all as deleted', async () => {
      await testMassDelete('markAllAsDeleted')
    })
    it('can destroy all permanently', async () => {
      await testMassDelete('destroyAllPermanently')
    })

    const testMassDeleteAvoidsFullFetch = async (methodName) => {
      const { database, tasks, cloneDatabase } = mockDatabase()

      await database.write(() =>
        database.batch(
          tasks.prepareCreate((t) => {
            t.name = 'foo'
          }),
          tasks.prepareCreate((t) => {
            t.name = 'foo'
          }),
        ),
      )

      // Records created above are immediately cached in `tasks`'s RecordCache -- database.batch()
      // adds them on 'created'. Simulate the common case of destroying records nobody has loaded
      // into memory yet (e.g. right after an app start) via a fresh Database over the same
      // (cloned) persisted data, which starts with an empty RecordCache.
      const freshDatabase = await cloneDatabase()
      const freshTasks = freshDatabase.collections.get('mock_tasks')
      const freshQuery = new Query(freshTasks, [Q.where('name', 'foo')])

      const querySpy = jest.spyOn(freshDatabase.adapter.underlyingAdapter, 'query')
      const findSpy = jest.spyOn(freshDatabase.adapter.underlyingAdapter, 'find')
      const queryIdsSpy = jest.spyOn(freshDatabase.adapter.underlyingAdapter, 'queryIds')
      const batchSpy = jest.spyOn(freshDatabase.adapter.underlyingAdapter, 'batch')
      const destroyMatchingSpy = jest.spyOn(
        freshDatabase.adapter.underlyingAdapter,
        'destroyMatching',
      )

      await freshDatabase.write(() => freshQuery[methodName]())

      // no full-row fetch for records nobody has loaded, and no separate id-resolution call or
      // per-id batch either -- destroyMatching() resolves and mutates in one adapter call
      expect(querySpy).not.toHaveBeenCalled()
      expect(findSpy).not.toHaveBeenCalled()
      expect(queryIdsSpy).not.toHaveBeenCalled()
      expect(batchSpy).not.toHaveBeenCalled()
      expect(destroyMatchingSpy).toHaveBeenCalledTimes(1)

      expect(await freshQuery.fetchCount()).toBe(0)
    }
    it('marks all as deleted without fetching full records for ids nobody has cached', async () => {
      await testMassDeleteAvoidsFullFetch('markAllAsDeleted')
    })
    it('destroys all permanently without fetching full records for ids nobody has cached', async () => {
      await testMassDeleteAvoidsFullFetch('destroyAllPermanently')
    })

    const testMassDeleteUpdatesLiveSubscription = async (methodName) => {
      const { database, tasks } = mockDatabase()
      const query = new Query(tasks, [Q.where('name', 'foo')])

      await database.write(() =>
        tasks.create((t) => {
          t.name = 'foo'
        }),
      )

      const observer = jest.fn()
      const unsubscribe = query.experimentalSubscribe(observer)
      await database.adapter.getLocal('nothing') // flush the queue, see waitFor() above

      expect(observer).toHaveBeenCalledTimes(1)
      expect(observer.mock.calls[0][0]).toHaveLength(1)

      // this record is now cached (fetched above) -- destroying it must still remove it from the
      // live subscription's own result list by identity, not just from the DB
      await database.write(() => query[methodName]())

      expect(observer).toHaveBeenCalledTimes(2)
      expect(observer.mock.calls[1][0]).toHaveLength(0)

      unsubscribe()
    }
    it('correctly updates a live subscription when marking an already-cached record as deleted', async () => {
      await testMassDeleteUpdatesLiveSubscription('markAllAsDeleted')
    })
    it('correctly updates a live subscription when destroying an already-cached record permanently', async () => {
      await testMassDeleteUpdatesLiveSubscription('destroyAllPermanently')
    })
  })

  it(`has wmelon tag`, () => {
    const query = new Query(mockCollection, [Q.where('id', 'abcdef')])
    expect(query.constructor._wmelonTag).toBe('query')
  })
})
