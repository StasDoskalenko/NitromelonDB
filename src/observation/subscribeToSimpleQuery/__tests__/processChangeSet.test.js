import processChangeSet from '../processChangeSet'
import legacyProcessChangeSet from './legacyProcessChangeSet'

// processChangeSet only reads `record._raw` and compares records by identity
const makeRecord = (id, name) => ({ id, _raw: { id, name } })
const matcher = (raw) => raw.name === 'foo'
const created = (record) => ({ record, type: 'created' })
const updated = (record) => ({ record, type: 'updated' })
const destroyed = (record) => ({ record, type: 'destroyed' })

const run = (initial, changeSet) => {
  const records = initial.slice()
  const set = new Set(records)
  const shouldEmit = processChangeSet(changeSet, matcher, records, set)
  return { records, set, shouldEmit }
}

const expectInSync = ({ records, set }) => {
  expect(set.size).toBe(records.length)
  expect(records.every((record) => set.has(record))).toBe(true)
}

describe('processChangeSet', () => {
  it('appends records that start matching, in change order', () => {
    const a = makeRecord('a', 'foo')
    const b = makeRecord('b', 'foo')
    const c = makeRecord('c', 'foo')
    const result = run([a], [created(c), updated(b)])
    expect(result.shouldEmit).toBe(true)
    expect(result.records).toEqual([a, c, b])
    expectInSync(result)
  })

  it('removes destroyed and no-longer-matching records, keeping the order of the rest', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => makeRecord(id, 'foo'))
    const records = [a, b, c, d]
    const set = new Set(records)
    b._raw.name = 'nope'
    const shouldEmit = processChangeSet([destroyed(c), updated(b)], matcher, records, set)
    expect(shouldEmit).toBe(true)
    expect(records).toEqual([a, d])
    expectInSync({ records, set })
  })

  it('mutates the given array in place', () => {
    const a = makeRecord('a', 'foo')
    const b = makeRecord('b', 'foo')
    const records = [a, b]
    const set = new Set(records)
    processChangeSet([destroyed(a), created(makeRecord('c', 'foo'))], matcher, records, set)
    expect(records.map((r) => r.id)).toEqual(['b', 'c'])
  })

  it('does not emit or change anything for irrelevant changes', () => {
    const a = makeRecord('a', 'foo')
    const other = makeRecord('x', 'bar')
    const initial = [a]
    const result = run(initial, [created(other), updated(other), destroyed(other), updated(a)])
    expect(result.shouldEmit).toBe(false)
    expect(result.records).toEqual([a])
    expectInSync(result)
  })

  it('moves a record to the end when it stops and starts matching in one change set', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => makeRecord(id, 'foo'))
    const records = [a, b, c]
    const set = new Set(records)
    const changeSet = [
      { record: a, type: 'updated', name: 'nope' },
      { record: a, type: 'updated', name: 'foo' },
    ]
    // Change the raw between the two changes, like two updates that each notify in turn
    const stepped = changeSet.map((change) => ({
      get record() {
        change.record._raw.name = change.name
        return change.record
      },
      type: change.type,
    }))
    processChangeSet(stepped, matcher, records, set)
    expect(records).toEqual([b, c, a])
    expectInSync({ records, set })
  })

  it('drops a record that is added and then destroyed in one change set', () => {
    const a = makeRecord('a', 'foo')
    const b = makeRecord('b', 'foo')
    const result = run([a], [created(b), destroyed(b)])
    expect(result.shouldEmit).toBe(true)
    expect(result.records).toEqual([a])
    expectInSync(result)
  })

  it('handles a large change set (regression: used to be quadratic)', () => {
    const count = 50000
    const initial = []
    for (let i = 0; i < count; i += 1) {
      initial.push(makeRecord(`i${i}`, 'foo'))
    }
    const incoming = []
    for (let i = 0; i < count; i += 1) {
      incoming.push(makeRecord(`n${i}`, 'foo'))
    }
    // every other existing record stops matching, every new record is added
    const changeSet = []
    initial.forEach((record, i) => {
      if (i % 2 === 0) {
        record._raw.name = 'nope'
      }
      changeSet.push(updated(record))
    })
    incoming.forEach((record) => changeSet.push(created(record)))

    const result = run(initial, changeSet)
    expect(result.shouldEmit).toBe(true)
    expect(result.records.length).toBe(count / 2 + count)
    expect(result.records[0]).toBe(initial[1])
    expect(result.records[count / 2 - 1]).toBe(initial[count - 1])
    expect(result.records[count / 2]).toBe(incoming[0])
    expect(result.records[result.records.length - 1]).toBe(incoming[count - 1])
    expectInSync(result)
  })

  it('keeps the array and the Set in step when the matcher throws mid change set', () => {
    // Both the splice path (one removal) and the compaction path (many removals)
    ;[1, 20].forEach((removalCount) => {
      const list = []
      for (let i = 0; i < removalCount + 2; i += 1) {
        list.push(makeRecord(`r${i}`, 'foo'))
      }
      const added = makeRecord('added', 'foo')
      const bad = makeRecord('bad', 'foo')
      const records = list.slice()
      const set = new Set(records)
      const throwingMatcher = (raw) => {
        if (raw.id === 'bad') {
          throw new Error('matcher failed')
        }
        return matcher(raw)
      }
      const changeSet = [
        ...list.slice(0, removalCount).map(destroyed),
        created(added),
        updated(bad),
      ]
      expect(() => processChangeSet(changeSet, throwingMatcher, records, set)).toThrow(
        'matcher failed',
      )
      // Same as the old one-by-one version: changes before the throw are applied
      expect(records).toEqual([...list.slice(removalCount), added])
      expectInSync({ records, set })
    })
  })

  it('gives the same result as the old indexOf/splice implementation (randomized)', () => {
    // Small deterministic PRNG so failures are reproducible
    let seed = 42
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const pick = (array) => array[Math.floor(random() * array.length)]

    for (let round = 0; round < 300; round += 1) {
      const pool = []
      for (let i = 0; i < 30; i += 1) {
        pool.push(makeRecord(`r${i}`, random() < 0.5 ? 'foo' : 'bar'))
      }
      const initial = pool.filter((record) => matcher(record._raw))
      const legacyRecords = initial.slice()
      const records = initial.slice()
      const set = new Set(records)

      for (let batch = 0; batch < 4; batch += 1) {
        // Each change carries the raw name to apply when it is processed, so both
        // implementations see the same sequence of record states
        const steps = []
        // Up to 39 changes, so both the splice path (few removals) and the compaction path (many
        // removals) are exercised
        const length = Math.floor(random() * 40)
        for (let i = 0; i < length; i += 1) {
          steps.push({
            record: pick(pool),
            type: pick(['created', 'updated', 'updated', 'destroyed']),
            name: random() < 0.5 ? 'foo' : 'bar',
          })
        }
        const toChangeSet = () =>
          steps.map((step) => ({
            get record() {
              step.record._raw.name = step.name
              return step.record
            },
            type: step.type,
          }))

        const expected = legacyProcessChangeSet(toChangeSet(), matcher, legacyRecords)
        const actual = processChangeSet(toChangeSet(), matcher, records, set)
        expect(actual).toBe(expected)
        expect(records).toEqual(legacyRecords)
        expectInSync({ records, set })
      }
    }
  })
})
