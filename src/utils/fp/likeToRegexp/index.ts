// Turns a SQL `LIKE` pattern into a RegExp that matches the same strings as SQLite's built-in
// (non-ICU) `LIKE` operator does. It is used where SQLite does not run the query: the incremental
// observation matcher (on every adapter, SQLite included) and the LokiJS adapter. When the two
// disagree, an observed `Q.like` list drifts away from what a fresh fetch returns.
//
// SQLite semantics mirrored here (see `patternCompare` in sqlite3's func.c):
// - `%` matches any sequence of zero or more characters, `_` matches exactly one character. A
//   character is one Unicode code point (one UTF-8 character in SQLite), so `_` matches a whole
//   emoji; hence the `u` flag.
// - Every other pattern character is literal. Regex metacharacters are escaped, so `Q.like('50(%')`
//   or `Q.like('v1.2%')` mean what they say and never throw.
// - Case folding is ASCII-only: `a` matches `A`, but `é` does not match `É`.
// - Text stops at the first NUL character, in both the pattern and the value. That is what SQLite
//   does with bound parameters. The SQLite adapters write a `Q.like` pattern into the SQL text
//   instead, where a NUL ends the statement, so there a fetch with a NUL in the pattern fails.
// - SQLite reads lone UTF-16 surrogates and the noncharacters U+FFFE / U+FFFF as U+FFFD
//   (`sqlite3Utf8Read`), so they are all equal to each other and to U+FFFD.
//
// There is no ESCAPE character: WatermelonDB never emits an `ESCAPE` clause.

const syntaxCharacters = '^$\\.*+?()[]{}|/'
const anyCharacter = '[^\\0]'
const anyReplacedCharacter = '[\\ud800-\\udfff\\ufffd-\\uffff]'

function isReplacedCharacter(char: string): boolean {
  // `for…of` yields a surrogate pair as one two-unit string, so a one-unit surrogate is lone
  if (char.length !== 1) {
    return false
  }
  const code = char.charCodeAt(0)
  return (code >= 0xd800 && code <= 0xdfff) || code >= 0xfffd
}

// A run of wildcards, such as `%%` or `_%_`, becomes one quantifier. With one `[^\0]*` per `%`,
// a pattern like `%%%%%%%%x` makes the regex engine backtrack through every way of splitting the
// value between the stars, which can hang the JS thread on a long value that doesn't match.
// SQLite skips repeated wildcards the same way.
function encodeWildcards(underscores: number, hasPercent: boolean): string {
  if (hasPercent) {
    return underscores ? `${anyCharacter}{${underscores},}` : `${anyCharacter}*`
  }
  return underscores === 1 ? anyCharacter : `${anyCharacter}{${underscores}}`
}

function encodeCharacter(char: string): string {
  if (/^[a-zA-Z]$/.test(char)) {
    return `[${char.toLowerCase()}${char.toUpperCase()}]`
  } else if (isReplacedCharacter(char)) {
    return anyReplacedCharacter
  } else if (syntaxCharacters.includes(char)) {
    return `\\${char}`
  }
  return char
}

export default function likeToRegexp(likeQuery: string): RegExp {
  const pattern = String(likeQuery).split('\0')[0]
  let source = ''
  let underscores = 0
  let hasPercent = false
  for (const char of pattern) {
    if (char === '%') {
      hasPercent = true
    } else if (char === '_') {
      underscores += 1
    } else {
      if (hasPercent || underscores) {
        source += encodeWildcards(underscores, hasPercent)
        underscores = 0
        hasPercent = false
      }
      source += encodeCharacter(char)
    }
  }
  if (hasPercent || underscores) {
    source += encodeWildcards(underscores, hasPercent)
  }
  // The pattern cannot consume a NUL, so the match must end at the value's first NUL (or its end)
  return new RegExp(`^${source}(?:\\0[^]*)?$`, 'u')
}
