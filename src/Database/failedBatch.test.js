import Database from '.'
import SQLiteAdapter from '../adapters/sqlite'
import { mockDatabase, testSchema, modelClasses } from '../__tests__/testModels'
import { expectToRejectWithMessage } from '../__tests__/utils'
import { logger } from '../utils/common'

// What happens to prepared records when `database.batch()` rejects. Uses the real Node SQLite
// adapter, unless a test needs an adapter that fails or finishes on demand.

beforeAll(() => {
  require('fs').mkdirSync('.tmp', { recursive: true })
})

let counter = 0
const makeSqliteDatabase = () => {
  counter += 1
  const adapter = new SQLiteAdapter({
    schema: testSchema,
    dbName: `.tmp/failed-batch-${process.pid}-${counter}.db`,
  })
  return new Database({ adapter, modelClasses })
}

const savedRaw = (id) => ({
  id,
  body: 'saved',
  task_id: 't1',
  created_at: 1000,
  updated_at: 1000,
  _status: 'synced',
  _changed: '',
})

const setUp = async (db = makeSqliteDatabase()) => {
  const comments = db.get('mock_comments')
  const make = (id) => comments.prepareCreateFromDirtyRaw(savedRaw(id))
  const [a, b, c, unprepared] = [make('a'), make('b'), make('c'), make('unprepared')]
  await db.write(() => db.batch(a, b, c, unprepared))
  const fromDisk = async (id) => {
    const raws = await comments.query().unsafeFetchRaw()
    return raws.find((raw) => raw.id === id)
  }
  return { db, comments, make, a, b, c, unprepared, fromDisk }
}

const setBody = (body) => (record) => {
  record.body = body
}
const setTaskId = (id) => (record) => {
  record._setRaw('task_id', id)
}

const expectRestored = (record, raw) => {
  expect(record._raw).toBe(raw)
  expect(record._raw).toEqual(savedRaw(record.id))
  expect(record._preparedState).toBe(null)
  expect(record._preparedChanges).toBe(null)
  expect(record._isEditing).toBe(false)
}

const failingAdapter = (db, error) =>
  jest.spyOn(db.adapter, 'batch').mockImplementationOnce(() => Promise.reject(error))

// Each batch waits until it's told to succeed (and is then really saved) or fail
const holdBatches = (db) => {
  const save = db.adapter.batch.bind(db.adapter)
  const held = []
  jest.spyOn(db.adapter, 'batch').mockImplementation((operations) => {
    // like real adapters, which encode or clone the operations right away
    const copy = operations.map(([type, table, rawOrId]) => [
      type,
      table,
      typeof rawOrId === 'string' ? rawOrId : { ...rawOrId },
    ])
    return new Promise((resolve, reject) => {
      held.push({
        succeed: () => save(copy).then(resolve, reject),
        fail: () => reject(new Error('batch failed')),
      })
    })
  })
  return held
}

const outcome = (promise) =>
  promise.then(
    () => 'saved',
    (error) => error.message,
  )

describe('batch() that rejects', () => {
  const prepares = {
    update: (record) => record.prepareUpdate(setBody('unsaved')),
    markAsDeleted: (record) => record.prepareMarkAsDeleted(),
    destroyPermanently: (record) => record.prepareDestroyPermanently(),
  }
  const inWriter = (run) => (ctx) => ctx.db.write(() => run(ctx))
  const rejections = {
    'an unprepared record': [
      inWriter(({ db, a, b, unprepared }) => db.batch(a, unprepared, b)),
      `doesn't have a prepared create/update/delete`,
    ],
    'an unprepared record, in an array': [
      inWriter(({ db, a, b, unprepared }) => db.batch([a, null, unprepared, false, b])),
      `doesn't have a prepared create/update/delete`,
    ],
    'a disposable record': [
      inWriter(({ db, comments, a, b }) =>
        db.batch(a, comments.disposableFromDirtyRaw({ id: 'x' }), b),
      ),
      'Cannot batch a disposable record',
    ],
    'the same record twice': [
      inWriter(({ db, a, b }) => db.batch(a, a, b)),
      `doesn't have a prepared create/update/delete`,
    ],
    'something other than a record': [
      inWriter(({ db, a, b }) => db.batch(a, 'foo', b)),
      /undefined/,
    ],
    'multiple arrays': [
      inWriter(({ db, a, b }) => db.batch([a], [b])),
      'multiple arrays were passed',
    ],
    'an array and a record': [
      inWriter(({ db, a, b }) => db.batch([a], b)),
      'multiple arrays were passed',
    ],
    'an array passed to writer.batch()': [
      ({ db, a, b }) => db.write((writer) => writer.batch([a, b])),
      /undefined/,
    ],
    'a record and an array passed to writer.batch()': [
      ({ db, a, b }) => db.write((writer) => writer.batch(a, [b])),
      /undefined/,
    ],
    'not being in a writer': [
      ({ db, a, b }) => db.batch(a, b),
      'can only be called from inside of a Writer',
    ],
    'being in a reader': [
      ({ db, a, b }) => db.read(() => db.batch(a, b)),
      'can only be called from inside of a Writer',
    ],
    'an encoding error': [
      inWriter(({ db, a, b }) => {
        jest.spyOn(db.adapter.underlyingAdapter, 'batch').mockImplementationOnce(() => {
          throw new Error('cannot encode')
        })
        return db.batch(a, b)
      }),
      'cannot encode',
    ],
    'an adapter that throws synchronously': [
      inWriter(({ db, a, b }) => {
        jest.spyOn(db.adapter, 'batch').mockImplementationOnce(() => {
          throw new Error('cannot call adapter')
        })
        return db.batch(a, b)
      }),
      'cannot call adapter',
    ],
    'an adapter error': [
      inWriter(({ db, a, b }) => {
        failingAdapter(db, new Error('disk is full'))
        return db.batch(a, b)
      }),
      'disk is full',
    ],
    'a real SQLite error (duplicate id)': [
      inWriter(({ db, make, a, b }) => db.batch(a, make('unprepared'), b)),
      'UNIQUE constraint failed',
    ],
  }

  Object.entries(prepares).forEach(([type, prepare]) => {
    Object.entries(rejections).forEach(([reason, [run, message]]) => {
      it(`undoes a prepared ${type} after ${reason}`, async () => {
        const ctx = await setUp()
        const { db, comments, a, b, fromDisk } = ctx
        const [rawA, rawB] = [a._raw, b._raw]
        prepare(a)
        prepare(b)
        await expectToRejectWithMessage(run(ctx), message)

        expectRestored(a, rawA)
        expectRestored(b, rawB)
        expect(await comments.find('a')).toBe(a)
        expect(await fromDisk('a')).toMatchObject(savedRaw('a'))
        expect(await fromDisk('b')).toMatchObject(savedRaw('b'))

        // the record isn't stuck, and only the new change is saved
        await db.write(() => a.update(setTaskId('t2')))
        expect(await fromDisk('a')).toMatchObject({
          ...savedRaw('a'),
          task_id: 't2',
          updated_at: +a.updatedAt,
          _status: 'updated',
          _changed: 'updated_at,task_id',
        })
        await db.write(() => b.destroyPermanently())
        expect(await fromDisk('b')).toBe(undefined)
      })
    })
  })

  it('undoes a mixed batch, and it can be retried', async () => {
    const { db, comments, make, a, b, c, fromDisk } = await setUp()
    const raws = [a._raw, b._raw, c._raw]
    const created = make('created')
    const prepareAll = () => [
      a.prepareUpdate(setBody('new')),
      created,
      b.prepareMarkAsDeleted(),
      c.prepareDestroyPermanently(),
    ]
    await db.write(async () => {
      await expectToRejectWithMessage(
        db.batch(...prepareAll(), make('unprepared')),
        'UNIQUE constraint failed',
      )
      ;[a, b, c].forEach((record, i) => expectRestored(record, raws[i]))
      expect(await comments.query().fetchCount()).toBe(4)

      await db.batch(prepareAll())
    })
    expect(await fromDisk('a')).toMatchObject({ body: 'new' })
    expect(await fromDisk('b')).toBe(undefined)
    expect((await db.adapter.find('mock_comments', 'b'))._status).toBe('deleted')
    expect(await fromDisk('c')).toBe(undefined)
    expect(await comments.find('created')).toBe(created)
  })

  it('undoes update(), markAsDeleted() and destroyPermanently()', async () => {
    const { db, a } = await setUp()
    const raw = a._raw
    await db.write(async () => {
      const calls = [
        () => a.update(setBody('unsaved')),
        () => a.markAsDeleted(),
        () => a.destroyPermanently(),
        () => a.experimentalMarkAsDeleted(),
        () => a.experimentalDestroyPermanently(),
      ]
      for (const call of calls) {
        failingAdapter(db, new Error('disk is full'))
        await expectToRejectWithMessage(call(), 'disk is full')
        expectRestored(a, raw)
      }
    })
  })

  it('rethrows the original error', async () => {
    const { db, a } = await setUp()
    const error = new Error('disk is full')
    failingAdapter(db, error)
    await db.write(async () => {
      await expect(a.update(setBody('unsaved'))).rejects.toBe(error)
    })
  })

  it('restores the original _raw object if the updater replaced it', async () => {
    const { db, a } = await setUp()
    const raw = a._raw
    failingAdapter(db, new Error('disk is full'))
    await db.write(async () => {
      const update = a.update((record) => {
        record._raw = { ...record._raw, body: 'replaced', extra: 1 }
      })
      await expectToRejectWithMessage(update, 'disk is full')
    })
    expectRestored(a, raw)
  })

  it('does not notify observers', async () => {
    const { db, comments, a } = await setUp()
    const observer = jest.fn()
    a.experimentalSubscribe(observer)
    comments.experimentalSubscribe(observer)
    db.experimentalSubscribe(['mock_comments'], observer)
    failingAdapter(db, new Error('disk is full'))
    await db.write(() => expectToRejectWithMessage(a.update(setBody('unsaved')), 'disk is full'))
    expect(observer).not.toHaveBeenCalled()
  })

  it('keeps prepared creates, so that they can be batched again', async () => {
    const { db, comments, make, a, unprepared, fromDisk } = await setUp()
    const created = make('created')
    created._raw.body = 'new'
    await db.write(async () => {
      await expectToRejectWithMessage(
        db.batch(created, a.prepareUpdate(), make('unprepared')),
        'UNIQUE constraint failed',
      )
      expect(created._preparedState).toBe('create')
      await expectToRejectWithMessage(db.batch(created, unprepared), `doesn't have a prepared`)
      expect(created._preparedState).toBe('create')
      expect(created.body).toBe('new')

      await db.batch(created)
      expect(created._preparedState).toBe(null)
    })
    expect(await fromDisk('created')).toMatchObject({ body: 'new' })
    expect(await comments.find('created')).toBe(created)
  })

  it('clears _preparedState set by hand, and leaves the values', async () => {
    const { db, a, b, unprepared } = await setUp()
    await db.write(async () => {
      const setByHand = () => {
        ;[a, b].forEach((record) => {
          record._raw.body = 'by hand'
          record._preparedState = 'update'
        })
      }
      setByHand()
      failingAdapter(db, new Error('disk is full'))
      await expectToRejectWithMessage(db.batch(a, b), 'disk is full')
      expect([a._preparedState, a.body]).toEqual([null, 'by hand'])
      expect([b._preparedState, b.body]).toEqual([null, 'by hand'])

      setByHand()
      await expectToRejectWithMessage(db.batch(a, unprepared, b), `doesn't have a prepared`)
      expect([a._preparedState, a.body]).toEqual([null, 'by hand'])
      expect([b._preparedState, b.body]).toEqual([null, 'by hand'])
    })
  })

  it('does not reuse values from a change that was abandoned by hand', async () => {
    const { db, a } = await setUp()
    await db.write(async () => {
      a.prepareUpdate(setBody('abandoned'))
      a._preparedState = null
      a._raw.body = 'restored by hand'

      failingAdapter(db, new Error('disk is full'))
      await expectToRejectWithMessage(a.update(setBody('unsaved')), 'disk is full')
      expect(a.body).toBe('restored by hand')
      expect(a._preparedChanges).toBe(null)
    })
  })

  it('leaves the values if the updater itself saved the record', async () => {
    const { db, a, fromDisk } = await setUp()
    await db.write(async () => {
      let nested
      a.prepareUpdate((record) => {
        nested = record.update(setBody('nested'))
        record._isEditing = true
        record._setRaw('task_id', 'outer')
      })
      failingAdapter(db, new Error('disk is full'))
      const outer = outcome(db.batch(a))
      await nested
      expect(await outer).toBe('disk is full')
    })
    expect((await fromDisk('a')).body).toBe('nested')
    // must not go back to the values from before the nested update, which was saved
    expect(a.body).toBe('nested')
    expect(a._preparedState).toBe(null)
  })

  it('works with LokiJS, which does not share _raw', async () => {
    const { db, a, make, fromDisk } = await setUp(mockDatabase().db)
    const raw = a._raw
    jest.spyOn(logger, 'warn').mockImplementation(() => {})
    jest.spyOn(logger, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    await db.write(async () => {
      await a.update(setBody('saved'))
      Object.assign(raw, savedRaw('a'))
      expect((await fromDisk('a'))._status).toBe('updated')

      // Creates are inserted first, so this fails before the update is applied
      await expectToRejectWithMessage(
        db.batch(a.prepareUpdate(setBody('unsaved')), make('unprepared')),
        /duplicate/i,
      )
    })
    expectRestored(a, raw)
    expect((await fromDisk('a')).body).toBe('saved')
  })
})

describe('batch() that is saved, but then throws', () => {
  it('keeps the new values if a subscriber throws', async () => {
    const { db, a, b, fromDisk } = await setUp()
    db.experimentalSubscribe(['mock_comments'], () => {
      throw new Error('subscriber failed')
    })
    await db.write(() =>
      expectToRejectWithMessage(
        db.batch(a.prepareUpdate(setBody('new')), b.prepareMarkAsDeleted()),
        'subscriber failed',
      ),
    )
    expect(a.body).toBe('new')
    expect(a.syncStatus).toBe('updated')
    expect(b.syncStatus).toBe('deleted')
    expect(a._preparedChanges).toBe(null)
    expect(await fromDisk('a')).toMatchObject(a._raw)
  })
  it('keeps the new values if verbose logging throws', async () => {
    const { db, a, fromDisk } = await setUp()
    await db.write(async () => {
      a.prepareUpdate(setBody('new'))
      db.experimentalIsVerbose = true
      jest.spyOn(logger, 'debug').mockImplementation(() => {
        throw new Error('logger failed')
      })
      await expectToRejectWithMessage(db.batch(a), 'logger failed')
    })
    expect(a.body).toBe('new')
    expect(await fromDisk('a')).toMatchObject(a._raw)
  })
})

describe('Copies of prepared values', () => {
  it('are dropped once saved', async () => {
    const { db, a, b, c } = await setUp()
    await db.write(async () => {
      a.prepareUpdate(setBody('new'))
      expect(a._preparedChanges.length).toBe(1)
      await db.batch(a, b.prepareMarkAsDeleted(), c.prepareDestroyPermanently())
    })
    ;[a, b, c].forEach((record) => expect(record._preparedChanges).toBe(null))
  })
  it('are dropped by markAllAsDeleted() and destroyAllPermanently()', async () => {
    for (const method of ['markAllAsDeleted', 'destroyAllPermanently']) {
      const { db, comments, a } = await setUp()
      await db.write(() => comments.query()[method]())
      expect(a.syncStatus).toBe('deleted')
      expect(a._preparedState).toBe(null)
      expect(a._preparedChanges).toBe(null)
    }
  })
})

describe('A record prepared again while its earlier batch is still running', () => {
  const updates = [setBody('first'), setTaskId('second'), setBody('third')]
  // All combinations of 2 and 3 batches that succeed or fail
  const cases = [2, 3].flatMap((count) =>
    Array.from({ length: 2 ** count }, (_, bits) =>
      Array.from({ length: count }, (__, i) => Boolean(bits & (1 << i))),
    ),
  )
  cases.forEach((results) => {
    const name = results.map((ok) => (ok ? 'saved' : 'failed')).join(', ')
    it(`has its last saved values after: ${name}`, async () => {
      const { db, a, fromDisk } = await setUp()
      const raw = a._raw
      const held = holdBatches(db)
      await db.write(async () => {
        const after = [{ ...raw }]
        const batches = results.map((_, i) => {
          const batch = outcome(a.update(updates[i]))
          after.push({ ...raw })
          return batch
        })
        const latest = after[after.length - 1]
        let saved = 0
        for (let i = 0; i < results.length; i += 1) {
          results[i] ? held[i].succeed() : held[i].fail()
          expect(await batches[i]).toBe(results[i] ? 'saved' : 'batch failed')
          if (results[i]) {
            saved = i + 1
          }
          // Newer values are never overwritten by an earlier batch
          const isLast = i === results.length - 1
          expect(a._raw).toEqual(isLast ? after[saved] : latest)
        }
        expect(a._raw).toBe(raw)
        expect(a._preparedState).toBe(null)
        expect(a._preparedChanges).toBe(null)
        // memory and disk agree
        expect(await fromDisk('a')).toMatchObject(a._raw)
      })
    })
  })

  it('goes back to the first values if the second batch fails before the first one', async () => {
    for (const isFirstSaved of [true, false]) {
      const { db, a, unprepared, fromDisk } = await setUp()
      const held = holdBatches(db)
      await db.write(async () => {
        const first = outcome(a.update(setBody('first')))
        await expectToRejectWithMessage(
          db.batch(a.prepareUpdate(setBody('second')), unprepared),
          `doesn't have a prepared`,
        )
        expect(a.body).toBe('first')
        isFirstSaved ? held[0].succeed() : held[0].fail()
        await first
        expect(a.body).toBe(isFirstSaved ? 'first' : 'saved')
        expect(a._preparedChanges).toBe(null)
        expect(await fromDisk('a')).toMatchObject(a._raw)
      })
    }
  })

  it('does not undo a running batch if the record is passed to batch() again unprepared', async () => {
    const { db, a, fromDisk } = await setUp()
    const held = holdBatches(db)
    await db.write(async () => {
      const first = outcome(a.update(setBody('first')))
      await expectToRejectWithMessage(db.batch(a), `doesn't have a prepared`)
      expect(a.body).toBe('first')
      held[0].succeed()
      await first
    })
    expect(a.body).toBe('first')
    expect(await fromDisk('a')).toMatchObject(a._raw)
  })

  it('works when the second change is a delete', async () => {
    const { db, a } = await setUp()
    const raw = a._raw
    const held = holdBatches(db)
    await db.write(async () => {
      const first = outcome(a.update(setBody('first')))
      const second = outcome(a.markAsDeleted())
      held[0].fail()
      await first
      expect(a.syncStatus).toBe('deleted')
      held[1].fail()
      await second
    })
    expectRestored(a, raw)
  })

  it('is undone if the second change was prepared, but then abandoned by hand', async () => {
    const { db, a } = await setUp()
    const held = holdBatches(db)
    await db.write(async () => {
      const first = outcome(a.update(setBody('first')))
      a.prepareUpdate(setBody('second'))
      a._preparedState = null
      held[0].fail()
      await first
    })
    expect(a.body).toBe('saved')
  })
})
