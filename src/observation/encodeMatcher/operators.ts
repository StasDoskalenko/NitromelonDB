/* eslint-disable eqeqeq */

import likeToRegexp from '../../utils/fp/likeToRegexp'

import type { Value, CompoundValue, Operator } from '../../QueryDescription'

type OperatorFunction = (left: Value, right: CompoundValue) => boolean

const between: OperatorFunction = (left, range) => {
  const [lower, upper] = range as [Value, Value]
  return (left as number) >= (lower as number) && (left as number) <= (upper as number)
}

export const rawFieldEquals: OperatorFunction = (left, right) => left == right

const rawFieldNotEquals: OperatorFunction = (left, right) => !(left == right)

const noNullComparisons =
  (operator: OperatorFunction): OperatorFunction =>
  (left, right) => {
    // return false if any operand is null/undefined
    if (left == null || right == null) {
      return false
    }

    return operator(left, right)
  }

// Same as `a > b`, but `5 > undefined` is also true
const weakGt: OperatorFunction = (left, right) =>
  (left as number) > (right as number) || (left != null && right == null)

const handleLikeValue = (value: Value): string => (typeof value === 'string' ? value : '')

// The matcher runs once per changed record, so compile each pattern once. A RegExp without the
// `g` or `y` flag keeps no state between `test` calls, so sharing one is safe. Bounded, because
// patterns usually come from user input.
const likeRegexpCache: Map<string, RegExp> = new Map()
const likeRegexpCacheSize = 64

const cachedLikeToRegexp = (pattern: string): RegExp => {
  let regexp = likeRegexpCache.get(pattern)
  if (!regexp) {
    if (likeRegexpCache.size >= likeRegexpCacheSize) {
      likeRegexpCache.clear()
    }
    regexp = likeToRegexp(pattern)
    likeRegexpCache.set(pattern, regexp)
  }
  return regexp
}

// Both are wrapped in `noNullComparisons`: in SQLite, `NULL LIKE '%'` and `NULL NOT LIKE 'x'` are
// NULL, not true (a missing column is NULL too)
export const like: OperatorFunction = (left, right) =>
  cachedLikeToRegexp(right as string).test(handleLikeValue(left))

export const notLike: OperatorFunction = (left, right) =>
  !cachedLikeToRegexp(right as string).test(handleLikeValue(left))

const oneOf: OperatorFunction = (value, values) => (values as Value[]).includes(value)
const notOneOf: OperatorFunction = (value, values) => !(values as Value[]).includes(value)

const gt: OperatorFunction = (a, b) => (a as number) > (b as number)
const gte: OperatorFunction = (a, b) => (a as number) >= (b as number)
const lt: OperatorFunction = (a, b) => (a as number) < (b as number)
const lte: OperatorFunction = (a, b) => (a as number) <= (b as number)
const includes: OperatorFunction = (a, b) => typeof a === 'string' && a.includes(b as string)

const operators: { [operator in Operator]: OperatorFunction } = {
  eq: rawFieldEquals,
  notEq: rawFieldNotEquals,
  gt: noNullComparisons(gt),
  gte: noNullComparisons(gte),
  weakGt,
  lt: noNullComparisons(lt),
  lte: noNullComparisons(lte),
  oneOf,
  notIn: noNullComparisons(notOneOf),
  between,
  like: noNullComparisons(like),
  notLike: noNullComparisons(notLike),
  includes,
}

export default operators
