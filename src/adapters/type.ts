import type { SerializedQuery } from '../Query'
import type { TableName, AppSchema } from '../Schema'
import type { SchemaMigrations } from '../Schema/migrations'
import type { RecordId } from '../Model'
import type { RawRecord } from '../RawRecord'
import type { ResultCallback } from '../utils/fp/Result'

import type { SQLiteQuery, SQL } from './sqlite/type'
import type { Loki } from './lokijs/type'

export type CachedFindResult = RecordId | RawRecord | null | undefined
export type CachedQueryResult = Array<RecordId | RawRecord>
export type BatchOperationType = 'create' | 'update' | 'markAsDeleted' | 'destroyPermanently'
export type BatchOperation =
  | ['create', TableName, RawRecord]
  | ['update', TableName, RawRecord]
  | ['markAsDeleted', TableName, RecordId]
  | ['destroyPermanently', TableName, RecordId]

export type UnsafeExecuteOperations =
  | { sqls: SQLiteQuery[] }
  | { sqlString: SQL } // JSI-only
  | { loki: (loki: Loki) => void }

export interface DatabaseAdapter {
  schema: AppSchema

  dbName: string

  migrations?: SchemaMigrations | null // TODO: Not optional

  // Fetches given (one) record or null. Should not send raw object if already cached in JS
  find(table: TableName, id: RecordId, callback: ResultCallback<CachedFindResult>): void

  // Fetches matching records. Should not send raw object if already cached in JS
  query(query: SerializedQuery, callback: ResultCallback<CachedQueryResult>): void

  // Fetches IDs of matching records
  queryIds(query: SerializedQuery, callback: ResultCallback<RecordId[]>): void

  // Fetches unsafe, unsanitized objects according to query. You must not mutate these objects.
  unsafeQueryRaw(query: SerializedQuery, callback: ResultCallback<unknown[]>): void

  // Counts matching records
  count(query: SerializedQuery, callback: ResultCallback<number>): void

  // Executes multiple prepared operations
  batch(operations: BatchOperation[], callback: ResultCallback<void>): void

  // Permanently destroys (or marks as deleted) every record matching `query`, in a single
  // operation -- without ever fetching full rows or instantiating them. Returns the ids that
  // were actually affected, already evicted from this adapter's own "already sent to JS" record
  // cache (if it has one). Powers Query#markAllAsDeleted()/destroyAllPermanently(); see there and
  // Database#_performMassDestroy for why this exists instead of resolving ids and batching by id.
  //
  // Required on this interface, but Database#_performMassDestroy still checks for it at runtime
  // (typeof adapter.destroyMatching === 'function') and falls back to the old resolve-then-batch
  // approach -- with a one-time console warning -- for a JS (non-TS-checked) or pre-existing
  // custom adapter that predates this method. Implement it for the real speedup; don't rely on
  // the fallback, which exists for compatibility, not as a supported permanent option.
  destroyMatching(
    query: SerializedQuery,
    permanently: boolean,
    callback: ResultCallback<RecordId[]>,
  ): void

  // Return marked as deleted records
  getDeletedRecords(tableName: TableName, callback: ResultCallback<RecordId[]>): void

  // Optional. Of `tableNames`, the ones with at least one record that isn't synced (created,
  // updated or marked as deleted locally), in one round trip. Sync uses it to skip looking for
  // local changes in every other table; without it, sync checks every table one by one.
  tablesWithLocalChanges?(tableNames: TableName[], callback: ResultCallback<TableName[]>): void

  // Destroy deleted records from sync
  destroyDeletedRecords(
    tableName: TableName,
    recordIds: RecordId[],
    callback: ResultCallback<void>,
  ): void

  // Unsafely adds records from a serialized (json) SyncPullResult provided earlier via native API
  unsafeLoadFromSync(jsonId: number, callback: ResultCallback<unknown>): void

  // Provides JSON for use by unsafeLoadFromSync
  provideSyncJson(id: number, syncPullResultJson: string, callback: ResultCallback<void>): void

  // Destroys the whole database, its schema, indexes, everything.
  unsafeResetDatabase(callback: ResultCallback<void>): void

  // Performs work on the underlying database - see concrete DatabaseAdapter implementation for more details
  unsafeExecute(work: UnsafeExecuteOperations, callback: ResultCallback<void>): void

  // Fetches string value from local storage
  getLocal(key: string, callback: ResultCallback<string | null | undefined>): void

  // Sets string value to a local storage key
  setLocal(key: string, value: string, callback: ResultCallback<void>): void

  // Removes key from local storage
  removeLocal(key: string, callback: ResultCallback<void>): void

  // Optional (SQLiteAdapter on iOS/Android/Windows). Whether the open database is encrypted
  isEncrypted?(callback: ResultCallback<boolean>): void

  // Optional (SQLiteAdapter on iOS/Android/Windows). Encrypts, re-keys, or ('') decrypts the
  // database in place. Called by Database#unsafe_EncryptDB()/unsafe_DecryptDB() from a writer
  unsafeChangeEncryptionKey?(newPassphrase: string, callback: ResultCallback<void>): void

  // Optional. Rebuilds the database file without the space deleted rows left behind. Called by
  // Database#vacuum() from a writer. Answers once the file on disk is done, and changes no data
  vacuum?(callback: ResultCallback<void>): void
}
