/* eslint-disable no-console */
// Not picked up by `yarn jest`/`yarn test` (its name doesn't match jest.config.js's testMatch).
// Run explicitly: `yarn benchmark:observer` (see package.json).
//
// Wall-clock time of one simple-query observer processing a change set, comparing:
//   - "old": indexOf + splice per changed record (legacyProcessChangeSet.js)
//   - "new": Set membership; few removals spliced, many removals compacted in one pass
//     (processChangeSet.ts)
// All records match the query, as in an unfiltered list screen during a pull. "new" excludes the
// Set build, which each observer pays once, on its first change set; "set build" shows that cost.
// Best of 5 runs.
//
// Sample output (Apple Silicon Mac, Node, under Jest; your numbers will vary): see the PR.

import processChangeSet from '../processChangeSet'
import legacyProcessChangeSet from './legacyProcessChangeSet'

const matcher = (raw) => raw.name !== 'nope'
const makeRecords = (prefix, count) => {
  const records = []
  for (let i = 0; i < count; i += 1) {
    records.push({ _raw: { id: `${prefix}${i}`, name: 'foo' } })
  }
  return records
}

const scenarios = {
  // a pull of N new records into an empty observed list, notified once (#196)
  'created into empty list': (n) => ({
    initial: [],
    changes: () => makeRecords('n', n).map((record) => ({ record, type: 'created' })),
  }),
  // N updates of records that are already in the list (no emission)
  'updated, all in list': (n) => {
    const initial = makeRecords('i', n)
    return { initial, changes: () => initial.map((record) => ({ record, type: 'updated' })) }
  },
  // N records of the list destroyed
  'destroyed, all in list': (n) => {
    const initial = makeRecords('i', n)
    return { initial, changes: () => initial.map((record) => ({ record, type: 'destroyed' })) }
  },
  // one record in the middle of the list destroyed (the common single delete)
  'one destroyed from list': (n) => {
    const initial = makeRecords('i', n)
    return { initial, changes: () => [{ record: initial[n >> 1], type: 'destroyed' }] }
  },
}

const time = (fn) => {
  const start = process.hrtime.bigint()
  fn()
  return Number(process.hrtime.bigint() - start) / 1e6
}

const measure = (scenario, n, impl) => {
  const runs = []
  for (let i = 0; i < 5; i += 1) {
    const { initial, changes } = scenario(n)
    const changeSet = changes()
    const records = initial.slice()
    if (impl === 'old') {
      runs.push(time(() => legacyProcessChangeSet(changeSet, matcher, records)))
    } else if (impl === 'set') {
      runs.push(time(() => new Set(records)))
    } else {
      const set = new Set(records)
      runs.push(time(() => processChangeSet(changeSet, matcher, records, set)))
    }
  }
  return Math.min(...runs)
}

describe('processChangeSet benchmark', () => {
  it('compares old and new', () => {
    const lines = [
      '| scenario | records | old (ms) | new (ms) | set build, once (ms) |',
      '| --- | ---: | ---: | ---: | ---: |',
    ]
    Object.entries(scenarios).forEach(([name, scenario]) => {
      ;[10000, 50000].forEach((n) => {
        const oldMs = measure(scenario, n, 'old')
        const newMs = measure(scenario, n, 'new')
        const setMs = measure(scenario, n, 'set')
        lines.push(
          `| ${name} | ${n} | ${oldMs.toFixed(2)} | ${newMs.toFixed(2)} | ${setMs.toFixed(2)} |`,
        )
      })
    })
    console.log(lines.join('\n'))
  })
})
