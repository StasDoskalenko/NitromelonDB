/* eslint-disable global-require */

import { logger, invariant, type ConnectionTag } from '../../../utils/common'
import { _triggerOnLowMemory } from '../../../utils/common/memory'
import type { ResultCallback } from '../../../utils/fp/Result'
import sqliteCodeName from './sqliteCodeName'
import type { Nitromelon, NitromelonDatabase } from '../../../nitro/Nitromelon.nitro'
import type {
  DatabaseEncryptionState,
  DispatcherType,
  SQLiteAdapterOptions,
  SqliteDispatcher,
  SqliteDispatcherMethod,
  SqliteDispatcherOptions,
} from '../type'

type NativeDatabase = {
  [methodName: string]: ((...args: unknown[]) => unknown) | undefined
}

type SchemaColumn = { name: string; type: string; isOptional?: boolean | undefined }
type SchemaTable = { columnArray: SchemaColumn[] }

function nitroSyncSchema(schema: unknown): { tables: Record<string, SchemaTable> } {
  const tablesIn = (schema as { tables: Record<string, SchemaTable> }).tables
  const tables: Record<string, SchemaTable> = {}
  Object.keys(tablesIn).forEach((name) => {
    tables[name] = {
      columnArray: tablesIn[name].columnArray.map((column) => ({
        name: column.name,
        type: column.type,
        ...(column.isOptional === true ? { isOptional: true } : {}),
      })),
    }
  })
  return { tables }
}

// The JS bundle is newer than the native app it runs in
function nativeMethodMissingError(methodName: string, db: object, prefix: string = ''): Error {
  const missing = new Error(
    `${prefix}NitromelonDB: the native build has no method ${methodName}. The JS bundle is newer than the native app (for example an over-the-air JS update, or a native rebuild that was skipped). Rebuild and reinstall the native app. Resetting the database will not fix this. Native methods present: ${Object.keys(
      db,
    ).join(',')}`,
  ) as Error & { code: string }
  missing.code = 'native_method_missing'
  return missing
}

let cachedNitromelon: Nitromelon | null | undefined

function nitromelonOrNull(): Nitromelon | null {
  if (cachedNitromelon !== undefined) {
    return cachedNitromelon
  }

  try {
    // `/index` is required: Metro prefers package-root `nitro.json` over `nitro/index.js`.
    const nitroModule = require('../../../nitro/index') as { nitromelon: Nitromelon }
    if (typeof nitroModule.nitromelon?.createAdapter !== 'function') {
      cachedNitromelon = null
      return null
    }
    cachedNitromelon = nitroModule.nitromelon
    return nitroModule.nitromelon
  } catch (error) {
    logger.warn(
      '[SQLite] Failed to load Nitromelon HybridObject. If the next error says to install react-native-nitro-modules, this is the underlying cause:',
      error,
    )
    cachedNitromelon = null
    return null
  }
}

class SqliteSyncDispatcher implements SqliteDispatcher {
  _db: NitromelonDatabase | NativeDatabase
  _nitro: Nitromelon
  _unsafeErrorListener: (error: Error) => void
  _isClosed: boolean = false

  // Fails every call (initialize first, so it's a set-up error) when the native build can't honor
  // an option it was given
  _unsupportedOptionError: Error | null = null

  constructor(
    dbName: string,
    {
      usesExclusiveLocking,
      storeWholeNumbersAsIntegers,
      commitDurability,
      passphrase = '',
      allowUnencrypted = false,
      plaintextHeader = false,
    }: SqliteDispatcherOptions,
  ) {
    this._unsafeErrorListener = () => {}
    const nitro = nitromelonOrNull()
    invariant(
      nitro,
      'SQLiteAdapter could not create a native database. Install react-native-nitro-modules and rebuild.',
    )
    this._nitro = nitro
    this._db = nitro.createAdapter(dbName, usesExclusiveLocking)
    // First: the connection opens on the first call that needs it (initialize), with this key
    if (passphrase) {
      const { setEncryption } = this._db as NitromelonDatabase | NativeDatabase as NativeDatabase
      invariant(
        typeof setEncryption === 'function',
        'SQLiteAdapter: this native build of NitromelonDB is older than its JavaScript and has no encryption. Rebuild the native app.',
      )
      setEncryption.call(this._db, passphrase, allowUnencrypted, plaintextHeader)
    }
    // Before anything is written. Native builds older than the option don't have the method; they
    // keep binding every number as REAL (and the schema leaves number columns untyped either way)
    if (storeWholeNumbersAsIntegers) {
      ;(
        this._db as NitromelonDatabase | NativeDatabase as NativeDatabase
      ).setStoreWholeNumbersAsIntegers?.(true)
    }
    // Before the connection opens: it's part of the connection's set-up. Never ignored on a native
    // build older than the option, which would keep the platform's default without saying so
    if (commitDurability) {
      const { setCommitDurability } = this._db as
        NitromelonDatabase | NativeDatabase as NativeDatabase
      if (typeof setCommitDurability === 'function') {
        setCommitDurability.call(this._db, commitDurability)
      } else {
        this._unsupportedOptionError = nativeMethodMissingError(
          'setCommitDurability',
          this._db,
          'SQLiteAdapter commitDurability needs a newer native build. ',
        )
      }
    }
    ;(this._db as NitromelonDatabase).onMemoryWarning(() => _triggerOnLowMemory())
  }

  call<T>(name: SqliteDispatcherMethod, _args: unknown[], callback: ResultCallback<T>): void {
    let methodName: string = name
    let args = _args

    if (this._unsupportedOptionError && name !== 'unsafeCloseConnection') {
      callback({ error: this._unsupportedOptionError })
      return
    }

    if (this._isClosed) {
      // As on Node, closing again does nothing. Every other call fails: the native object can't
      // reopen a connection it closed
      if (name === 'unsafeCloseConnection') {
        callback({ value: undefined as T })
      } else {
        callback({
          error: new Error(
            `Cannot run database method ${name} because the connection was closed with unsafeCloseConnection(). Create a new SQLiteAdapter to open the database again.`,
          ),
        })
      }
      return
    }

    if (methodName === 'unsafeCloseConnection') {
      // The HybridObject's name for it
      methodName = 'unsafeClose'
    } else if (methodName === 'query' && !global.HermesInternal) {
      methodName = 'queryAsArray'
    } else if (
      (methodName === 'query' || methodName === 'unsafeQueryRaw') &&
      (this._db as NativeDatabase)[`${methodName}JSI`]
    ) {
      // Raw-JSI variants build JS objects straight from SQLite rows, skipping Nitro's AnyMap
      // copy (see HybridNitromelonDatabase::queryJSI). Older native builds don't have them.
      methodName = `${methodName}JSI`
    } else if (methodName === 'batch' && (this._db as NativeDatabase).batchJSI) {
      // Reads the encoded batch straight from JS arrays (see HybridNitromelonDatabase::batchJSI).
      // batchJSON's JSON.stringify of every batch fragments Hermes' heap on large syncs.
      methodName = 'batchJSI'
    } else if (methodName === 'batch') {
      // Older native builds
      methodName = 'batchJSON'
      args = [JSON.stringify(args[0])]
    } else if (methodName === 'unsafeLoadFromSync') {
      args = [args[0], nitroSyncSchema(args[1]), args[2], args[3]]
    } else if (methodName === 'provideSyncJson') {
      try {
        this._nitro.provideSyncJson(args[0] as number, args[1] as string)
        callback({ value: undefined as T })
      } catch (error) {
        this._unsafeErrorListener(error as Error)
        callback({ error: error as Error })
      }
      return
    }

    try {
      const method = (this._db as NativeDatabase)[methodName]
      if (!method) {
        throw nativeMethodMissingError(methodName, this._db)
      }
      // Nitro HybridObject methods read NativeState from `this`.
      let result = method.apply(this._db, args)
      if (methodName === 'unsafeClose') {
        this._isClosed = true
      }
      if (result instanceof Error) {
        throw result
      } else if (result instanceof Promise) {
        // changeEncryptionKey runs on a native background thread
        ;(result as Promise<T>).then(
          (value) => callback({ value }),
          (error: unknown) => {
            const annotated = withErrorCode(error as Error)
            this._unsafeErrorListener(annotated)
            callback({ error: annotated })
          },
        )
      } else {
        if (methodName === 'queryAsArray') {
          result = (
            require('./decodeQueryResult') as { default: (records: unknown[]) => unknown }
          ).default(result as unknown[])
        }
        callback({ value: result as T })
      }
    } catch (error) {
      const annotated = withErrorCode(error as Error)
      this._unsafeErrorListener(annotated)
      callback({ error: annotated })
    }
  }
}

// Native encryption errors start with their code (`[encryption_key_invalid] ...`, see
// native/shared/SqliteEncryption.h), and so do errors from opening, setting up, migrating,
// resetting and writing (`[database_full] ...`, see rethrowWithErrorCode in
// native/nitro/HybridNitromelonDatabase.cpp). Nitro passes only the message, so put it back on
// error.code
const NATIVE_ERROR_CODE =
  /\[(encryption_unavailable|encryption_key_invalid|encryption_key_required|database_not_encrypted|rekey_failed|encryption_salt_missing|database_full|database_busy|database_io|database_corrupt|database_error)\]/

// Every error SQLite reports has its extended result code in the message (`... - sqlite error 1555
// (UNIQUE constraint failed: tasks.id)`, see Database::sqliteErrorMessage). Its name goes on
// error.sqliteCode, as on Node
const NATIVE_SQLITE_CODE = / - sqlite error (\d+)\b/

export function withErrorCode(error: Error): Error {
  if (!error || typeof error.message !== 'string') {
    return error
  }
  const coded = error as Error & { code?: string; sqliteCode?: string }
  const code = NATIVE_ERROR_CODE.exec(error.message)
  if (code) {
    coded.code = code[1]
  }
  const sqliteCode = NATIVE_SQLITE_CODE.exec(error.message)
  const name = sqliteCode && sqliteCodeName(Number(sqliteCode[1]))
  if (name) {
    coded.sqliteCode = name
  }
  return error
}

export function isEncryptionAvailable(): boolean {
  const nitro = nitromelonOrNull()
  // Native builds older than encryption don't have the method
  return (
    !!nitro && typeof nitro.isEncryptionAvailable === 'function' && nitro.isEncryptionAvailable()
  )
}

// SQLiteAdapter says how to turn on the native build itself
export function encryptionUnavailableHint(): string {
  return ''
}

export function getDatabaseEncryptionState(dbName: string): DatabaseEncryptionState {
  const nitro = nitromelonOrNull()
  invariant(
    nitro && typeof nitro.getDatabaseEncryptionState === 'function',
    'getDatabaseEncryptionState() needs a native build of NitromelonDB with encryption support. Rebuild the native app.',
  )
  return nitro.getDatabaseEncryptionState(dbName) as DatabaseEncryptionState
}

export const makeDispatcher = (
  type: DispatcherType,
  _tag: ConnectionTag,
  dbName: string,
  options: SqliteDispatcherOptions,
): SqliteDispatcher => {
  if (type === 'nitro' || type === 'jsi') {
    return new SqliteSyncDispatcher(dbName, options)
  }
  throw new Error(`SQLiteAdapter does not support dispatcher type ${type} on this platform`)
}

export function getDispatcherType(options: SQLiteAdapterOptions): DispatcherType {
  if (options.jsi === false) {
    throw new Error(
      'SQLiteAdapter NativeModules interop was removed. React Native uses Nitro only. Pass `{ jsi: false }` is no longer supported; use LokiJSAdapter on web or the Node/Electron SQLite adapter.',
    )
  }

  if (nitromelonOrNull()) {
    return 'nitro'
  }

  throw new Error(
    'SQLiteAdapter requires react-native-nitro-modules. Install the peer and rebuild the native app.',
  )
}
