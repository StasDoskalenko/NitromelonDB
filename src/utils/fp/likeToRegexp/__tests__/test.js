import Database from 'better-sqlite3'
import fc from 'fast-check'

import likeToRegexp from '../index'

// The oracle: SQLite's own LIKE, as used by the SQLite adapters for fetches. It binds the pattern,
// while the adapters write it into the SQL text; the two only differ for a NUL in the pattern.
const db = new Database(':memory:')
const likeStatement = db.prepare('select ? like ? as result').pluck()
const sqliteLike = (value, pattern) => likeStatement.get(value, pattern) === 1

afterAll(() => db.close())

// [pattern, value, does SQLite match?]
const cases = [
  // Regex metacharacters are literal
  ['v1.2%', 'v1.2.3', true],
  ['v1.2%', 'v1x2', false],
  ['a+b', 'a+b', true],
  ['a+b', 'aab', false],
  ['[ab]%', '[ab]', true],
  ['[ab]%', 'a', false],
  ['a*', 'a*', true],
  ['a*', 'aaa', false],
  ['a?', 'a?', true],
  ['a?', 'a', false],
  ['^a$', '^a$', true],
  ['a|b', 'a', false],
  ['a{2}', 'aa', false],
  ['a{2}', 'a{2}', true],
  ['(a)', '(a)', true],
  ['50(%', '50(x', true],
  ['50(%', '50x', false],
  ['%)', 'smile :)', true],
  ['a]b}c/', 'a]b}c/', true],
  ['a-z', 'a-z', true],
  ['a-z', 'b', false],
  // Backslash is literal (there is no ESCAPE clause)
  ['a\\%', 'a\\b', true],
  ['a\\%', 'a%', false],
  ['a\\_', 'a\\x', true],
  ['\\d', '1', false],
  ['\\d', '\\d', true],
  // ASCII-only case folding
  ['lorem%', 'LOREM ipsum', true],
  ['%IPSUM', 'lorem ipsum', true],
  ['é%', 'École', false],
  ['É%', 'école', false],
  ['é%', 'école', true],
  ['k', 'K', false], // Kelvin sign
  ['ß', 'SS', false],
  // `_` is exactly one character (code point), `%` is zero or more
  ['_', '😀', true],
  ['__', '😀', false],
  ['%__%', '😀', false],
  ['a_c', 'a😀c', true],
  ['_', '', false],
  ['%', '', true],
  ['_%_', 'ab', true],
  ['%', 'Lorem\n\nIpsum', true],
  ['_', '\n', true],
  ['😀%', '😀!', true],
  // NUL ends the text, in the pattern and in the value
  ['a', 'a\u0000b', true],
  ['a\u0000b', 'a', true],
  ['a\u0000b', 'a\u0000c', true],
  ['a_', 'a\u0000b', false],
  ['a%', 'a\u0000b', true],
  // Lone surrogates reach SQLite as U+FFFD
  ['\ud800', '\udc00', true],
  ['\ud800', '�', true],
  ['�', '\ud800', true],
  ['_', '\ud800', true],
  ['\ud800', 'a', false],
  ['😀', '\ud83d', false],
  // ...and so do the noncharacters U+FFFE / U+FFFF
  ['\ufffd', '\ufffe', true],
  ['\uffff', '\ud800', true],
  ['a\ufffe', 'A\uffff', true],
  ['\ufffe', '\ufffc', false],
  // Runs of wildcards
  ['%%a', 'xa', true],
  ['a%%', 'a', true],
  ['_%_', 'a', false],
  ['_%_', 'ab', true],
  ['%_%_%', 'abc', true],
  ['%__%', 'a', false],
  ['__%', '\ud83d\ude00a', true],
  ['___', 'ab', false],
  ['___', 'abc', true],
]

describe('likeToRegexp', () => {
  it.each(cases)('%j matches %j: %s (same as SQLite)', (pattern, value, expected) => {
    expect(sqliteLike(value, pattern)).toBe(expected) // keeps this table honest
    expect(likeToRegexp(pattern).test(value)).toBe(expected)
  })

  it('never throws, whatever the pattern', () => {
    const nasty = '^$\\.*+?()[]{}|/-%_\u0000\ud800'
    for (const char of nasty) {
      expect(() => likeToRegexp(char)).not.toThrow()
      expect(() => likeToRegexp(`%${char}${char}%`)).not.toThrow()
    }
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (pattern) => {
        likeToRegexp(pattern)
      }),
    )
  })

  it('does not backtrack through runs of wildcards', () => {
    // With one `[^\0]*` per `%`, three of them already took ~15 s here (every split of the value
    // between the stars); thirty would never finish
    const value = 'a'.repeat(5000)
    expect(likeToRegexp(`${'%'.repeat(30)}x`).test(value)).toBe(false)
    expect(likeToRegexp(`${'%_'.repeat(30)}x`).test(value)).toBe(false)
  })

  // Characters that have tripped the matcher before, plus wildcards and case pairs
  const interestingChar = fc.constantFrom(
    ...'.()[]{}*+?^$|\\/-,:'.split(''),
    '%',
    '_',
    'a',
    'A',
    'b',
    'B',
    'z',
    'Z',
    '1',
    ' ',
    '\n',
    'é',
    'É',
    'ß',
    'K',
    '😀',
    '\u0000',
    '\ud800',
    '\udc00',
    '�',
    '\ufffe',
    '\uffff',
  )
  const anyChar = fc.oneof(
    { weight: 4, arbitrary: interestingChar },
    { weight: 1, arbitrary: fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }) },
  )
  const text = fc.array(anyChar, { maxLength: 8 }).map((chars) => chars.join(''))

  it('agrees with SQLite LIKE on generated patterns and values', () => {
    fc.assert(
      fc.property(text, text, (pattern, value) => {
        expect(likeToRegexp(pattern).test(value)).toBe(sqliteLike(value, pattern))
      }),
      { numRuns: 5000 },
    )
  })

  it('agrees with SQLite LIKE when the value is built to match the pattern', () => {
    // Random pairs rarely match, so also derive values from the pattern itself
    const fill = fc.array(anyChar, { maxLength: 3 }).map((chars) => chars.join(''))
    const patternAndValue = fc
      .array(fc.tuple(anyChar, fill, fc.boolean()), { maxLength: 8 })
      .map((parts) => {
        let pattern = ''
        let value = ''
        parts.forEach(([char, filler, flipCase]) => {
          pattern += char
          if (char === '%') {
            value += filler
          } else if (char === '_') {
            value += filler.slice(0, 2) || 'x'
          } else {
            value += flipCase ? char.toUpperCase() : char
          }
        })
        return [pattern, value]
      })
    fc.assert(
      fc.property(patternAndValue, ([pattern, value]) => {
        expect(likeToRegexp(pattern).test(value)).toBe(sqliteLike(value, pattern))
      }),
      { numRuns: 5000 },
    )
  })
})
