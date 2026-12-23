import Database from './Database'
import type { EncryptionConfig } from './encryption'
import type { CommitDurability, NativeBridgeBatchOperation, SQLiteArg } from '../type'
import encodeDestroyMatchingMutation from '../encodeDestroyMatchingMutation'
import { USER_OBJECTS_QUERY, tablesWithoutVersionError } from '../tablesWithoutVersion'

const { randomUUID } = require('crypto') as { randomUUID: () => string }

export const RESET_ID_KEY = '__nitromelon_reset_id'

// storeWholeNumbersAsIntegers: better-sqlite3 binds a JS number as REAL and a BigInt as INTEGER.
// Same rule as bindNumber() in native/shared/Database-sqlite.cpp
const isStorableAsInteger = (value: number): boolean =>
  Number.isInteger(value) && Math.abs(value) <= 2 ** 53 && !Object.is(value, -0)

function fixArgs(args: SQLiteArg[], wholeNumbersAsIntegers: boolean = false): unknown[] {
  return args.map((value) => {
    if (typeof value === 'boolean') {
      return value ? 1 : 0
    }
    if (wholeNumbersAsIntegers && typeof value === 'number' && isStorableAsInteger(value)) {
      return BigInt(value)
    }
    return value
  })
}

type Migrations = { from: number; to: number; sql: string }

class MigrationNeededError extends Error {
  databaseVersion: number

  type: string

  constructor(databaseVersion: number) {
    super('MigrationNeededError')
    this.databaseVersion = databaseVersion
    this.type = 'MigrationNeededError'
    this.message = 'MigrationNeededError'
  }
}

class SchemaNeededError extends Error {
  type: string

  constructor() {
    super('SchemaNeededError')
    this.type = 'SchemaNeededError'
    this.message = 'SchemaNeededError'
  }
}

// Unix absolute path (`/…`), a `file:` URI, or a Windows drive-letter path
// (`D:\…` / `D:/…`) — anything else is relative to cwd.
const isAbsolutePath = (dbName: string): boolean =>
  dbName.startsWith('/') || dbName.startsWith('file:') || /^[a-zA-Z]:[/\\]/.test(dbName)

export function getPath(dbName: string): string {
  if (dbName === ':memory:' || dbName === 'file::memory:') {
    return dbName
  }

  let path = isAbsolutePath(dbName) ? dbName : `${process.cwd()}/${dbName}`
  if (path.indexOf('.db') === -1) {
    if (path.indexOf('?') >= 0) {
      const index = path.indexOf('?')
      path = `${path.substring(0, index)}.db${path.substring(index)}`
    } else {
      path = `${path}.db`
    }
  }

  return path
}

class DatabaseDriver {
  static sharedMemoryConnections: { [dbName: string]: Database } = {}

  database: Database = undefined as unknown as Database

  // SQLiteAdapter's storeWholeNumbersAsIntegers (set by DatabaseBridge)
  storeWholeNumbersAsIntegers: boolean = false

  // SQLiteAdapter's `encryption` passphrase and ifUnencrypted (set by DatabaseBridge)
  encryption: EncryptionConfig = {}

  // SQLiteAdapter's commitDurability (set by DatabaseBridge)
  commitDurability: CommitDurability | undefined

  constructor(encryption: EncryptionConfig = {}, commitDurability?: CommitDurability) {
    this.encryption = encryption
    this.commitDurability = commitDurability
  }

  cachedRecords: { [table: string]: Set<string> } = {}

  isSharedMemory: boolean = false

  initialize(dbName: string, schemaVersion: number): void {
    this.init(dbName)
    if (this.database.userVersion === 0 && this.database.queryRaw(USER_OBJECTS_QUERY).length) {
      throw tablesWithoutVersionError(dbName)
    }
    this.isCompatible(schemaVersion)
  }

  setUpWithSchema(dbName: string, schema: string, schemaVersion: number): void {
    this.init(dbName)
    this.unsafeResetDatabase({ version: schemaVersion, sql: schema })
    this.isCompatible(schemaVersion)
  }

  setUpWithMigrations(dbName: string, migrations: Migrations): void {
    this.init(dbName)
    this.migrate(migrations)
    this.isCompatible(migrations.to)
  }

  init(dbName: string): void {
    this.isSharedMemory = dbName.indexOf('mode=memory') > 0 && dbName.indexOf('cache=shared') > 0
    if (this.isSharedMemory) {
      const sharedDatabase = DatabaseDriver.sharedMemoryConnections[dbName]
      if (sharedDatabase) {
        this.database = sharedDatabase
        return
      }
    }

    const database = new Database(getPath(dbName), this.encryption, this.commitDurability)
    this.database = database
    if (this.isSharedMemory) {
      DatabaseDriver.sharedMemoryConnections[dbName] = database
    }
  }

  // Shared-memory connections are retained for process lifetime because another
  // adapter tag may reuse them. File-backed handles have explicit ownership.
  close(): void {
    if (!this.isSharedMemory && this.database?.instance.open) {
      this.database.instance.close()
    }
  }

  find(table: string, id: string): string | Record<string, unknown> | null {
    if (this.isCached(table, id)) {
      return id
    }

    const query = `SELECT * FROM '${table}' WHERE id == ? LIMIT 1`
    const results = this.database.queryRaw(query, [id])

    if (results.length === 0) {
      return null
    }

    this.markAsCached(table, id)
    return results[0]
  }

  cachedQuery(
    table: string,
    query: string,
    args: SQLiteArg[],
  ): Array<string | Record<string, unknown>> {
    const results = this.database.queryRaw(query, fixArgs(args, this.storeWholeNumbersAsIntegers))
    return results.map((row) => {
      const id = `${row.id}`
      if (this.isCached(table, id)) {
        return id
      }
      this.markAsCached(table, id)
      return row
    })
  }

  queryIds(query: string, args: SQLiteArg[]): string[] {
    return this.database
      .queryRaw(query, fixArgs(args, this.storeWholeNumbersAsIntegers))
      .map((row) => `${row.id}`)
  }

  unsafeQueryRaw(query: string, args: SQLiteArg[]): Record<string, unknown>[] {
    return this.database.queryRaw(query, fixArgs(args, this.storeWholeNumbersAsIntegers))
  }

  count(query: string, args: SQLiteArg[]): number {
    return this.database.count(query, fixArgs(args, this.storeWholeNumbersAsIntegers))
  }

  batch(operations: NativeBridgeBatchOperation[]): void {
    const newIds: Array<[string, string]> = []
    const removedIds: Array<[string, string]> = []

    this.database.inTransaction(() => {
      operations.forEach((operation) => {
        const [cacheBehavior, table, sql, argBatches] = operation
        argBatches.forEach((args) => {
          this.database.execute(sql, fixArgs(args, this.storeWholeNumbersAsIntegers))
          if (cacheBehavior === 1) {
            newIds.push([table as string, args[0] as string])
          } else if (cacheBehavior === -1) {
            removedIds.push([table as string, args[0] as string])
          }
        })
      })
    })

    newIds.forEach(([table, id]) => {
      this.markAsCached(table, id)
    })

    removedIds.forEach(([table, id]) => {
      this.removeFromCache(table, id)
    })
  }

  // Powers Query#markAllAsDeleted()/destroyAllPermanently() -- see encodeDestroyMatchingMutation
  // for what the resulting statement looks like and why.
  destroyMatching(
    table: string,
    sql: string,
    args: SQLiteArg[],
    permanently: boolean,
    isUnconditional: boolean,
  ): string[] {
    const fixedArgs = fixArgs(args, this.storeWholeNumbersAsIntegers)
    let ids: string[] = []

    this.database.inTransaction(() => {
      ids = this.database.queryRaw(sql, fixedArgs).map((row) => `${row.id}`)
      if (ids.length === 0) {
        return
      }

      const mutationSql = encodeDestroyMatchingMutation(table, sql, permanently, isUnconditional)
      this.database.execute(mutationSql, isUnconditional ? [] : fixedArgs)
    })

    ids.forEach((id) => this.removeFromCache(table, id))
    return ids
  }

  // MARK: - LocalStorage

  getLocal(key: string): unknown {
    const results = this.database.queryRaw('SELECT `value` FROM `local_storage` WHERE `key` = ?', [
      key,
    ])

    if (results.length > 0) {
      return results[0].value
    }

    return null
  }

  // MARK: - Record caching

  hasCachedTable(table: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.cachedRecords, table)
  }

  isCached(table: string, id: string): boolean {
    if (this.hasCachedTable(table)) {
      return this.cachedRecords[table].has(id)
    }
    return false
  }

  markAsCached(table: string, id: string): void {
    if (!this.hasCachedTable(table)) {
      this.cachedRecords[table] = new Set()
    }
    this.cachedRecords[table].add(id)
  }

  removeFromCache(table: string, id: string): void {
    if (this.hasCachedTable(table) && this.cachedRecords[table].has(id)) {
      this.cachedRecords[table].delete(id)
    }
  }

  // MARK: - Other private details

  isCompatible(schemaVersion: number): void {
    const databaseVersion = this.database.userVersion
    if (schemaVersion !== databaseVersion) {
      if (databaseVersion > 0 && databaseVersion < schemaVersion) {
        throw new MigrationNeededError(databaseVersion)
      } else {
        throw new SchemaNeededError()
      }
    }
  }

  unsafeResetDatabase(schema: { sql: string; version: number }): void {
    // The new schema goes in the same transaction as the wipe, so other connections to the file
    // never see a database without tables
    this.database.unsafeDestroyEverything(() => {
      this.database.executeStatements(schema.sql)
      this.database.userVersion = schema.version
      // A new ID on every reset, so other connections can tell a reset apart from other schema
      // changes (migrations, VACUUM), which also change `PRAGMA schema_version`
      this.database.execute(
        'INSERT OR REPLACE INTO `local_storage` (`key`, `value`) VALUES (?, ?)',
        [RESET_ID_KEY, randomUUID()],
      )
    })
    this.cachedRecords = {}
  }

  migrate(migrations: Migrations): void {
    const databaseVersion = this.database.userVersion

    if (`${databaseVersion}` !== `${migrations.from}`) {
      throw new Error(
        `Incompatbile migration set applied. DB: ${databaseVersion}, migration: ${migrations.from}`,
      )
    }

    this.database.inTransaction(() => {
      this.database.executeStatements(migrations.sql)
      this.database.userVersion = migrations.to
    })
  }
}

export default DatabaseDriver
