import fs from 'fs'
import path from 'path'
import sqliteCodeName from './sqliteCodeName'

const header = fs.readFileSync(
  path.resolve(__dirname, '../../../../native/vendor/sqlite/sqlite3.h'),
  'utf8',
)

// `#define SQLITE_BUSY 5 /* ... */`, from the "Result Codes" section
function primaryCodes() {
  const section = header.slice(
    header.indexOf('CAPI3REF: Result Codes'),
    header.indexOf('end-of-error-codes'),
  )
  return [...section.matchAll(/^#define (SQLITE_[A-Z]+) +(\d+)/gm)]
    .map(([, name, code]) => [name, Number(code)])
    .filter(([name]) => !['SQLITE_OK', 'SQLITE_ROW', 'SQLITE_DONE'].includes(name))
}

// `#define SQLITE_BUSY_RECOVERY (SQLITE_BUSY | (1<<8))`
function extendedCodes(primary) {
  const codes = new Map(primary)
  return [...header.matchAll(/^#define (SQLITE_\w+) +\((SQLITE_[A-Z]+) *\| *\((\d+) *<< *8\)\)/gm)]
    .filter(([, , primaryName]) => codes.has(primaryName))
    .map(([, name, primaryName, n]) => [name, codes.get(primaryName) + Number(n) * 256])
}

describe('sqliteCodeName', () => {
  it('names every error code of the vendored SQLite', () => {
    const primary = primaryCodes()
    const extended = extendedCodes(primary)
    // So a change of the header's format can't make this pass with nothing to check
    expect(primary.length).toBeGreaterThanOrEqual(28)
    expect(extended.length).toBeGreaterThanOrEqual(75)

    const expected = [...primary, ...extended]
    expect(expected.map(([, code]) => [sqliteCodeName(code), code])).toEqual(expected)
  })

  it('falls back to the primary code for an extended code it does not know', () => {
    expect(sqliteCodeName(19 + 200 * 256)).toBe('SQLITE_CONSTRAINT')
    // A gap: SQLite has no SQLITE_ABORT | (1<<8)
    expect(sqliteCodeName(4 + 256)).toBe('SQLITE_ABORT')
  })

  it('has no name for codes that are not errors', () => {
    ;[0, 100, 101, 255].forEach((code) => expect(sqliteCodeName(code)).toBe(undefined))
  })
})
