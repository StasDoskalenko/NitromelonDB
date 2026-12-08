import { mockDatabase } from '../../__tests__/testModels'

import Query from '../../Query'
import * as Q from '../../QueryDescription'

import subscribeToSimpleQuery from './index'

const makeMock = (db, name) =>
  db.write(() =>
    db.get('mock_tasks').create((mock) => {
      mock.name = name
    }),
  )

describe('subscribeToSimpleQuery', () => {
  it('observes changes correctly', async () => {
    const { db } = mockDatabase()

    // insert a few models
    const m1 = await makeMock(db, 'bad_name')
    const m2 = await makeMock(db, 'foo')

    // start observing
    const query = new Query(db.collections.get('mock_tasks'), [Q.where('name', 'foo')])
    const observer = jest.fn()
    const unsubscribe = subscribeToSimpleQuery(query, observer)

    // check initial matches
    await new Promise(process.nextTick) // give time to propagate
    expect(observer).toHaveBeenCalledWith([m2])

    // make some irrelevant changes (no emission)
    const m3 = await makeMock(db, 'irrelevant')
    await db.write(async () => {
      await m1.update((mock) => {
        mock.name = 'still_bad_name'
      })
      await m1.destroyPermanently()
    })

    // add a matching record
    const m4 = await makeMock(db, 'foo')
    expect(observer).toHaveBeenCalledWith([m2, m4])

    // change existing record to match
    await db.write(() =>
      m3.update((mock) => {
        mock.name = 'foo'
      }),
    )
    expect(observer).toHaveBeenCalledWith([m2, m4, m3])

    // change existing record to no longer match
    await db.write(() =>
      m4.update((mock) => {
        mock.name = 'nope'
      }),
    )
    expect(observer).toHaveBeenCalledWith([m2, m3])

    // change matching record in irrelevant ways (no emission)
    await db.write(() => m3.update())

    // remove matching record
    await db.write(() => m2.destroyPermanently())
    expect(observer).toHaveBeenCalledWith([m3])

    // ensure no extra emissions
    unsubscribe()
    expect(observer).toHaveBeenCalledTimes(5)
  })
  it('keeps Q.like lists equal to a fresh fetch, with regex metacharacters in the pattern', async () => {
    const { db } = mockDatabase()
    const collection = db.collections.get('mock_tasks')
    await makeMock(db, '50(a')
    await makeMock(db, 'v1.2')

    const patterns = ['50(%', 'v1.2%', '[ab]%', 'a+b', '%)']
    const observed = patterns.map((pattern) => {
      const query = new Query(collection, [Q.where('name', Q.like(pattern))])
      const observer = jest.fn()
      const unsubscribe = subscribeToSimpleQuery(query, observer)
      return { query, observer, unsubscribe }
    })
    await new Promise(process.nextTick)

    // Before the fix, the first write threw inside change notification ('50(%' is an invalid RegExp)
    // and 'v1x2' / 'aab' / 'a' were wrongly added to the observed lists
    for (const name of ['50(b', 'v1x2', 'v1.2.3', 'aab', 'a+b', 'a', '[ab]', ':)']) {
      // eslint-disable-next-line no-await-in-loop
      await makeMock(db, name)
    }

    for (const { query, observer, unsubscribe } of observed) {
      // eslint-disable-next-line no-await-in-loop
      const fetched = await query.fetch()
      const lastEmission = observer.mock.calls[observer.mock.calls.length - 1][0]
      expect(lastEmission.map((m) => m.name).sort()).toEqual(fetched.map((m) => m.name).sort())
      unsubscribe()
    }
    expect(
      observed.map(({ observer }) =>
        observer.mock.calls
          .at(-1)[0]
          .map((m) => m.name)
          .sort(),
      ),
    ).toEqual([['50(a', '50(b'], ['v1.2', 'v1.2.3'], ['[ab]'], ['a+b'], [':)']])
  })
})
