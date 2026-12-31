import DatabaseDriver from './DatabaseDriver'
import { EncryptionError, filePath, type EncryptionConfig } from './encryption'
import type {
  CommitDurability,
  InitializeStatus,
  NativeBridgeBatchOperation,
  SQLiteArg,
} from '../type'

type Connection = {
  driver: DatabaseDriver
  queue: Array<() => void>
  status: string
}

type TaggedError = Error & { type: string; databaseVersion?: number }

function asTaggedError(error: unknown): TaggedError | null {
  if (typeof error === 'object' && error !== null && 'type' in error) {
    const tagged = error as { type?: unknown; databaseVersion?: unknown; message?: unknown }
    if (typeof tagged.type === 'string') {
      return error as TaggedError
    }
  }
  return null
}

// The calls that native rejects with a code (rethrowWithErrorCode in
// native/nitro/HybridNitromelonDatabase.cpp): opening, setting up, migrating, resetting and writing
const SET_UP_CALLS = new Set([
  'initialize',
  'setUpWithSchema',
  'setUpWithMigrations',
  'unsafeResetDatabase',
])
const WRITE_CALLS = new Set(['batch', 'destroyMatching'])

const ERROR_CODES: { [sqliteCode: string]: string | undefined } = {
  SQLITE_FULL: 'database_full',
  SQLITE_BUSY: 'database_busy',
  SQLITE_IOERR: 'database_io',
  SQLITE_CORRUPT: 'database_corrupt',
  SQLITE_NOTADB: 'database_corrupt',
}

// better-sqlite3 puts SQLite's own code on error.code (`SQLITE_FULL`, `SQLITE_IOERR_WRITE`, ...).
// Use native's names instead, and keep SQLite's code on error.sqliteCode. A write that breaks a
// constraint isn't a fault of the database (the data broke a rule), so it has no code, as on native.
// In a set-up or migration it's a broken set-up: database_error
export function withErrorCode(error: Error, isWrite: boolean = false): Error {
  const coded = error as Error & { code?: unknown; sqliteCode?: string }
  const { code } = coded
  if (typeof code !== 'string' || !code.startsWith('SQLITE_')) {
    return error
  }
  const primaryCode = code.split('_', 2).join('_')
  coded.sqliteCode = code
  if (isWrite && primaryCode === 'SQLITE_CONSTRAINT') {
    delete coded.code
  } else {
    coded.code = ERROR_CODES[primaryCode] ?? 'database_error'
  }
  return error
}

class DatabaseBridge {
  connections: { [key: number]: Connection } = {}

  // Tags of adapters created with storeWholeNumbersAsIntegers
  wholeNumbersAsIntegers: Set<number> = new Set()

  // Passphrase and ifUnencrypted of adapters created with `encryption`
  encryption: Map<number, EncryptionConfig> = new Map()

  setEncryption(tag: number, config: EncryptionConfig | null): void {
    if (config?.passphrase) {
      this.encryption.set(tag, { ...config })
    } else {
      this.encryption.delete(tag)
    }
  }

  // commitDurability of adapters created with it
  commitDurability: Map<number, CommitDurability> = new Map()

  setCommitDurability(tag: number, commitDurability: CommitDurability | undefined): void {
    if (commitDurability) {
      this.commitDurability.set(tag, commitDurability)
    } else {
      this.commitDurability.delete(tag)
    }
  }

  newDriver(tag: number): DatabaseDriver {
    return new DatabaseDriver(this.encryption.get(tag), this.commitDurability.get(tag))
  }

  setStoreWholeNumbersAsIntegers(tag: number, enabled: boolean): void {
    if (enabled) {
      this.wholeNumbersAsIntegers.add(tag)
    } else {
      this.wholeNumbersAsIntegers.delete(tag)
    }
  }

  closeAllConnections(): void {
    const connections = Object.values(this.connections)
    this.connections = {}
    let firstError: unknown
    connections.forEach(({ driver }) => {
      try {
        driver.close()
      } catch (error) {
        firstError ??= error
      }
    })
    if (firstError) {
      throw firstError
    }
  }

  // MARK: - Asynchronous connections

  connected(tag: number, driver: DatabaseDriver): void {
    driver.storeWholeNumbersAsIntegers = this.wholeNumbersAsIntegers.has(tag)
    this.connections[tag] = { driver, queue: [], status: 'connected' }
  }

  waiting(tag: number, driver: DatabaseDriver): void {
    driver.storeWholeNumbersAsIntegers = this.wholeNumbersAsIntegers.has(tag)
    this.connections[tag] = { driver, queue: [], status: 'waiting' }
  }

  initialize(
    tag: number,
    databaseName: string,
    schemaVersion: number,
    resolve: (status: InitializeStatus) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    let driver: DatabaseDriver | undefined
    try {
      this.assertNoConnection(tag)
      driver = this.newDriver(tag)
      driver.initialize(databaseName, schemaVersion)
      this.connected(tag, driver)

      resolve({ code: 'ok' })
    } catch (error) {
      const tagged = asTaggedError(error)
      if (driver && tagged?.type === 'SchemaNeededError') {
        this.waiting(tag, driver)
        resolve({ code: 'schema_needed' })
      } else if (driver && tagged?.type === 'MigrationNeededError') {
        this.waiting(tag, driver)
        resolve({ code: 'migrations_needed', databaseVersion: tagged.databaseVersion as number })
      } else {
        driver?.close()
        this.sendReject(reject, error as Error, 'initialize')
      }
    }
  }

  setUpWithSchema(
    tag: number,
    databaseName: string,
    schema: string,
    schemaVersion: number,
    resolve: (value: boolean) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    const waitingDriver = this.connections[tag]?.driver
    const preserveSharedDatabase = waitingDriver?.isSharedMemory === true
    let driver: DatabaseDriver | undefined
    try {
      // A schema reset of a corrupt file recreates it, which Windows only allows
      // once the waiting handle is closed. Shared memory must stay open until the
      // replacement driver has acquired its own reference.
      if (!preserveSharedDatabase) waitingDriver?.close()
      driver = this.newDriver(tag)
      driver.setUpWithSchema(databaseName, schema, schemaVersion)
      if (preserveSharedDatabase) waitingDriver?.close()
      this.connectDriverAsync(tag, driver)
      resolve(true)
    } catch (error) {
      driver?.close()
      waitingDriver?.close()
      this.disconnectDriver(tag)
      this.sendReject(reject, error as Error, 'setUpWithSchema')
    }
  }

  setUpWithMigrations(
    tag: number,
    databaseName: string,
    migrations: string,
    fromVersion: number,
    toVersion: number,
    resolve: (value: boolean) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    const waitingDriver = this.connections[tag]?.driver
    const preserveSharedDatabase = waitingDriver?.isSharedMemory === true
    let driver: DatabaseDriver | undefined
    try {
      if (!preserveSharedDatabase) waitingDriver?.close()
      driver = this.newDriver(tag)
      driver.setUpWithMigrations(databaseName, {
        from: fromVersion,
        to: toVersion,
        sql: migrations,
      })
      if (preserveSharedDatabase) waitingDriver?.close()
      this.connectDriverAsync(tag, driver)
      resolve(true)
    } catch (error) {
      driver?.close()
      waitingDriver?.close()
      this.disconnectDriver(tag)
      this.sendReject(reject, error as Error, 'setUpWithMigrations')
    }
  }

  // MARK: - Asynchronous actions

  find(
    tag: number,
    table: string,
    id: string,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'find', (driver) => driver.find(table, id))
  }

  query(
    tag: number,
    table: string,
    query: string,
    args: SQLiteArg[],
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'query', (driver) =>
      driver.cachedQuery(table, query, args),
    )
  }

  queryIds(
    tag: number,
    query: string,
    args: SQLiteArg[],
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'queryIds', (driver) => driver.queryIds(query, args))
  }

  unsafeQueryRaw(
    tag: number,
    query: string,
    args: SQLiteArg[],
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'unsafeQueryRaw', (driver) =>
      driver.unsafeQueryRaw(query, args),
    )
  }

  count(
    tag: number,
    query: string,
    args: SQLiteArg[],
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'count', (driver) => driver.count(query, args))
  }

  batch(
    tag: number,
    operations: NativeBridgeBatchOperation[],
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'batch', (driver) => driver.batch(operations))
  }

  destroyMatching(
    tag: number,
    table: string,
    sql: string,
    args: SQLiteArg[],
    permanently: boolean,
    isUnconditional: boolean,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'destroyMatching', (driver) =>
      driver.destroyMatching(table, sql, args, permanently, isUnconditional),
    )
  }

  unsafeResetDatabase(
    tag: number,
    schema: string,
    schemaVersion: number,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'unsafeResetDatabase', (driver) =>
      driver.unsafeResetDatabase({ version: schemaVersion, sql: schema }),
    )
  }

  isEncrypted(
    tag: number,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'isEncrypted', (driver) => driver.database.isEncrypted)
  }

  // Encrypts, changes the key or (with '') decrypts. SQLite can't tell this connection that another
  // one in this process has the file open (the Node adapter doesn't use WAL, which natively makes
  // the change wait for the others), and the others would be left on a file whose key changed or
  // that was replaced. So it refuses, like natively, and changes nothing.
  changeEncryptionKey(
    tag: number,
    newPassphrase: string,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'changeEncryptionKey', (driver) => {
      const file = filePath(driver.database.path)
      const others = Object.entries(this.connections).filter(
        ([otherTag, { driver: other }]) =>
          Number(otherTag) !== tag &&
          other.database?.instance?.open &&
          file &&
          filePath(other.database.path) === file,
      )
      if (others.length) {
        throw new EncryptionError(
          'rekey_failed',
          `Couldn't change the encryption key: ${others.length} other connection(s) in this process have the database open. Close them first (adapter.unsafeCloseConnection). The database keeps its previous state.`,
        )
      }
      driver.database.changeEncryptionKey(newPassphrase)
      // For a connection this tag opens later (setUpWithSchema / setUpWithMigrations open their own)
      const config = this.encryption.get(tag)
      if (config) {
        this.encryption.set(
          tag,
          newPassphrase
            ? { ...config, passphrase: newPassphrase }
            : { ...config, allowUnencrypted: true },
        )
      }
      return undefined
    })
  }

  getLocal(
    tag: number,
    key: string,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    this.withDriver(tag, resolve, reject, 'getLocal', (driver) => driver.getLocal(key))
  }

  // Releases the native file handle and forgets the connection. After this,
  // the tag is unconnected — a caller that wants to reuse it must go through
  // `initialize` again, same as a fresh adapter.
  unsafeCloseConnection(
    tag: number,
    resolve: (value: undefined) => void,
    reject: (code: string, message: string, error: Error) => void,
  ): void {
    const connection = this.connections[tag]
    delete this.connections[tag]
    try {
      connection?.driver.close()
      resolve(undefined)
    } catch (error) {
      this.sendReject(reject, error as Error, 'unsafeCloseConnection')
    }
  }

  // MARK: - Helpers

  withDriver(
    tag: number,
    resolve: (value: unknown) => void,
    reject: (code: string, message: string, error: Error) => void,
    functionName: string,
    action: (driver: DatabaseDriver) => unknown,
  ): void {
    try {
      const connection = this.connections[tag]
      if (!connection) {
        throw new Error(`No driver for with tag ${tag} available`)
      }
      if (connection.status === 'connected') {
        const result = action(connection.driver)
        resolve(result)
      } else if (connection.status === 'waiting') {
        // consoleLog('Operation for driver (tagID) enqueued')
        // try again when driver is ready
        connection.queue.push(() => {
          this.withDriver(tag, resolve, reject, functionName, action)
        })
      }
    } catch (error) {
      this.sendReject(reject, error as Error, functionName)
    }
  }

  connectDriverAsync(tag: number, driver: DatabaseDriver): void {
    // No connection yet if initialize() failed and the app is now resetting the database
    const { queue = [] } = this.connections[tag] || {}
    driver.storeWholeNumbersAsIntegers = this.wholeNumbersAsIntegers.has(tag)
    this.connections[tag] = { driver, queue: [], status: 'connected' }

    queue.forEach((operation) => operation())
  }

  disconnectDriver(tag: number): void {
    const { queue = [] } = this.connections[tag] || {}
    delete this.connections[tag]

    queue.forEach((operation) => operation())
  }

  assertNoConnection(tag: number): void {
    if (this.connections[tag]) {
      throw new Error(`A driver with tag ${tag} already set up`)
    }
  }

  sendReject(
    reject: ((code: string, message: string, error: Error) => void) | undefined,
    error: Error,
    functionName: string,
  ): void {
    if (reject) {
      if (SET_UP_CALLS.has(functionName) || WRITE_CALLS.has(functionName)) {
        withErrorCode(error, WRITE_CALLS.has(functionName))
      }
      reject(`db.${functionName}.error`, error.message, error)
    } else {
      throw new Error(`db.${functionName} missing reject (${error.message})`)
    }
  }
}

const databaseBridge: DatabaseBridge = new DatabaseBridge()

export default databaseBridge
