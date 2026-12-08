/* eslint-disable no-console */
// Not picked up by `yarn jest`/`yarn test` (its name doesn't match jest.config.js's testMatch).
// Run explicitly: `yarn benchmark:observer` (see package.json).
//
// Wall-clock time of one simple-query observer processing a change set, comparing:
//   - "old": indexOf + splice per changed record (legacyProcessChangeSet.js)
//   - "new": Set membership + one compaction pass per change set (processChangeSet.ts)
// All records match the query, as in an unfiltered list screen during a pull. "new" includes
// building the Set. Best of 3 runs.
//
// Sample output (Apple Silicon Mac, Node, under Jest; your numbers will vary):
//   | scenario                | records | old (ms) | new (ms) |
//   | created into empty list |   10000 |     15.1 |      1.7 |
//   | created into empty list |   50000 |    426.2 |      9.9 |
//   | updated, all in list    |   10000 |     11.6 |      0.5 |
//   | updated, all in list    |   50000 |    381.9 |      3.0 |
//   | destroyed, all in list  |   10000 |      9.1 |      0.7 |
//   | destroyed, all in list  |   50000 |    429.2 |      5.6 |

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
}

const time = (fn) => {
  const start = process.hrtime.bigint()
  fn()
  return Number(process.hrtime.bigint() - start) / 1e6
}

const measure = (scenario, n, impl) => {
  const runs = []
  for (let i = 0; i < 3; i += 1) {
    const { initial, changes } = scenario(n)
    const changeSet = changes()
    const records = initial.slice()
    runs.push(
      impl === 'old'
        ? time(() => legacyProcessChangeSet(changeSet, matcher, records))
        : time(() => processChangeSet(changeSet, matcher, records, new Set(records))),
    )
  }
  return Math.min(...runs)
}

describe('processChangeSet benchmark', () => {
  it('compares old and new', () => {
    const lines = ['| scenario | records | old (ms) | new (ms) |', '| --- | ---: | ---: | ---: |']
    Object.entries(scenarios).forEach(([name, scenario]) => {
      ;[10000, 50000].forEach((n) => {
        const oldMs = measure(scenario, n, 'old')
        const newMs = measure(scenario, n, 'new')
        lines.push(`| ${name} | ${n} | ${oldMs.toFixed(1)} | ${newMs.toFixed(1)} |`)
      })
    })
    console.log(lines.join('\n'))
  })
})
