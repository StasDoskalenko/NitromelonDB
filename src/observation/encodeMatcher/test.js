import Query from '../../Query'
import * as Q from '../../QueryDescription'
import encodeMatcher from './index'
import canEncodeMatcher from './canEncode'

import { matchTests, naughtyMatchTests, naughtyLikeMatchTests } from '../../__tests__/databaseTests'

const mockModelClass = { table: 'tasks' }
const mockCollection = { modelClass: mockModelClass }

const makeDescription = (conditions) => new Query(mockCollection, conditions).description
const makeMatcher = (conditions) => encodeMatcher(makeDescription(conditions))

const expectTrue = (matcher, raw) => expect(matcher(raw)).toBe(true)
const expectFalse = (matcher, raw) => expect(matcher(raw)).toBe(false)

const unencodableQueries = [
  [Q.on('projects', 'team_id', 'abcdef')],
  [Q.experimentalJoinTables(['foo'])],
  [Q.experimentalNestedJoin('foo', 'bar')],
  [Q.sortBy('left_column', 'asc')],
  [Q.take(100)],
  [Q.take(100)],
  [Q.unsafeLokiTransform(() => {})],
  [Q.unsafeSqlQuery('select * from tasks')],
  // Nozbe/WatermelonDB#1679 -- a lone unsafeSqlExpr used to be treated as encodable
  [Q.unsafeSqlExpr('1 = 1')],
  [Q.unsafeLokiExpr({ foo: 'bar' })],
  [Q.where('foo', 'bar'), Q.unsafeSqlExpr('1 = 1')],
  [Q.or(Q.where('foo', 'bar'), Q.unsafeSqlExpr('1 = 1'))],
  [Q.and(Q.where('foo', 'bar'), Q.or(Q.unsafeLokiExpr({ foo: 'bar' })))],
  // Q.on nested in Q.and/Q.or used to reach the matcher and throw "Illegal Q.on"
  [Q.or(Q.on('projects', 'team_id', 'abcdef'))],
  [Q.and(Q.where('foo', 'bar'), Q.or(Q.where('foo', 'baz'), Q.on('projects', 'team_id', 'x')))],
]

describe('SQLite encodeMatcher', () => {
  matchTests.forEach((testCase) => {
    it(`passes db test: ${testCase.name}`, () => {
      if (testCase.skipMatcher) {
        return
      }
      const matcher = makeMatcher(testCase.query)

      testCase.matching.forEach((matchingRaw) => {
        expectTrue(matcher, matchingRaw)
      })

      testCase.nonMatching.forEach((nonMatchingRaw) => {
        expectFalse(matcher, nonMatchingRaw)
      })
    })
  })
  it('passes big-list-of-naughty-string matches', () => {
    naughtyMatchTests.forEach((testCase) => {
      // console.log(testCase.name)
      const matcher = makeMatcher(testCase.query)

      testCase.matching.forEach((matchingRaw) => {
        expectTrue(matcher, matchingRaw)
      })

      testCase.nonMatching.forEach((nonMatchingRaw) => {
        expectFalse(matcher, nonMatchingRaw)
      })
    })
  })
  it('passes big-list-of-naughty-string matches as Q.like patterns', () => {
    naughtyLikeMatchTests.forEach((testCase) => {
      const matcher = makeMatcher(testCase.query)
      testCase.matching.forEach((matchingRaw) => expectTrue(matcher, matchingRaw))
      testCase.nonMatching.forEach((nonMatchingRaw) => expectFalse(matcher, nonMatchingRaw))
    })
  })
  it('keeps Q.like results right when more patterns are live than the regexp cache holds', () => {
    const matchers = Array.from({ length: 200 }, (_, i) => [
      makeMatcher([Q.where('text1', Q.like(`item ${i}%`))]),
      makeMatcher([Q.where('text1', Q.notLike(`item ${i}%`))]),
    ])
    for (let round = 0; round < 2; round += 1) {
      matchers.forEach(([likeMatcher, notLikeMatcher], i) => {
        expectTrue(likeMatcher, { text1: `ITEM ${i}!` })
        expectFalse(likeMatcher, { text1: `item x${i}` })
        expectFalse(notLikeMatcher, { text1: `item ${i}` })
        expectTrue(notLikeMatcher, { text1: `item x${i}` })
      })
    }
  })
  it('throws on queries it cannot encode', () => {
    unencodableQueries.forEach((query) => {
      // console.log(query)
      expect(() => makeMatcher(query)).toThrow(`can't be encoded into a matcher`)
    })
  })
})

describe('canEncodeMatcher', () => {
  it(`can tell you if a query is encodable`, () => {
    expect(canEncodeMatcher(makeDescription([Q.where('foo', 'bar')]))).toBe(true)
    unencodableQueries.forEach((query) => {
      expect(canEncodeMatcher(makeDescription(query))).toBe(false)
    })
  })
})
