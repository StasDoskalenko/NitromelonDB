// NitromelonDB's native API for Nitro v1 hosts (NitroUI, `"environment": "bare"`).
//
// Same methods as the React Native spec in ../../src/nitro/Nitromelon.nitro.ts (Nitro 0.x), so
// the library's dispatcher (src/adapters/sqlite/makeDispatcher/index.native.ts) drives both. Two
// differences, both from Nitro v1:
// - Classes with decorators instead of interfaces with a platform type argument.
// - Nitro v1 has no `AnyMap`. Rows are `Record<string, SqliteValue>`, and the sync schema is typed.
//
// The raw-JSI fast paths (queryJSI, unsafeQueryRawJSI, batchJSI, setStoreWholeNumbersAsIntegers)
// are registered by hand in cpp/HybridNitromelonDatabase.cpp, outside the spec, as on React Native.
import { Android, iOS, type HybridObject } from 'nitro-core'

export * from '#nitro/NitromelonDatabase'
export * from '#nitro/Nitromelon'

export type SqliteValue = string | number | boolean | null
// Inline, not an alias: Nitrogen reads an aliased Record as an (empty) struct
export type NitromelonCachedRecord = string | Record<string, SqliteValue>
export type NitromelonFindResult = string | Record<string, SqliteValue> | null
export type NitromelonQueryAsArrayItem = string | SqliteValue[]
export type NitromelonLocalValue = string | null
export type NitromelonBatchOperation = [number, string | null, string, SqliteValue[][]]

export interface NitromelonInitializeResult {
  code: string
  databaseVersion?: number
}

export interface NitromelonSyncColumn {
  name: string
  type: string
  isOptional?: boolean
}

export interface NitromelonSyncTable {
  columnArray: NitromelonSyncColumn[]
}

export interface NitromelonSyncSchema {
  tables: Record<string, NitromelonSyncTable>
}

/** One database connection. Created by {@linkcode Nitromelon.createAdapter}. */
@iOS({
  language: 'c++',
  implementation: {
    className: 'HybridNitromelonDatabase',
    include: '"HybridNitromelonDatabase.hpp"',
  },
})
@Android({
  language: 'c++',
  implementation: {
    className: 'HybridNitromelonDatabase',
    include: '"HybridNitromelonDatabase.hpp"',
  },
})
export declare class NitromelonDatabase extends HybridObject {
  initialize(dbName: string, expectedVersion: number): NitromelonInitializeResult
  setUpWithSchema(dbName: string, schema: string, schemaVersion: number): void
  setUpWithMigrations(
    dbName: string,
    migrationSchema: string,
    fromVersion: number,
    toVersion: number,
  ): void
  find(tableName: string, id: string): NitromelonFindResult
  query(tableName: string, sql: string, args: SqliteValue[]): NitromelonCachedRecord[]
  queryAsArray(tableName: string, sql: string, args: SqliteValue[]): NitromelonQueryAsArrayItem[]
  queryIds(sql: string, args: SqliteValue[]): string[]
  unsafeQueryRaw(sql: string, args: SqliteValue[]): Record<string, SqliteValue>[]
  count(sql: string, args: SqliteValue[]): number
  batch(operations: NitromelonBatchOperation[]): void
  destroyMatching(
    table: string,
    sql: string,
    args: SqliteValue[],
    permanently: boolean,
    isUnconditional: boolean,
  ): string[]
  batchJSON(operations: string): void
  getLocal(key: string): NitromelonLocalValue
  unsafeLoadFromSync(
    jsonId: number,
    schema: NitromelonSyncSchema,
    preamble: string,
    postamble: string,
  ): Record<string, string>
  unsafeExecuteMultiple(sql: string): void
  unsafeResetDatabase(schema: string, schemaVersion: number): void
  unsafeClose(): void
  onMemoryWarning(callback: () => void): void
  setEncryption(passphrase: string, allowUnencrypted: boolean, plaintextHeader: boolean): void
  isEncrypted(): boolean
  hasPlaintextHeader(): boolean
  changeEncryptionKey(newPassphrase: string): Promise<void>
  encryptionProgress(): number
}

/** The module's entry point. The library creates one with `new Nitromelon()`. */
@iOS({
  language: 'c++',
  implementation: { className: 'HybridNitromelon', include: '"HybridNitromelon.hpp"' },
})
@Android({
  language: 'c++',
  implementation: { className: 'HybridNitromelon', include: '"HybridNitromelon.hpp"' },
})
export declare class Nitromelon extends HybridObject {
  public constructor()
  createAdapter(dbName: string, usesExclusiveLocking: boolean): NitromelonDatabase
  provideSyncJson(id: number, json: string): void
  getRandomIds(): string
  isEncryptionAvailable(): boolean
  getDatabaseEncryptionState(dbName: string): string
}
