# Plan: on-device test coverage

Status (re-audited 2026-12-02 against `master` @ `14758ac5`): **adapter-level coverage is done
and stable on real SQLite. Remaining: `Database`/writers/observers on device (Phase 3), a WAL
check after reset, and an app-upgrade flow (M11).**
Owner: TBD

The case IDs below (M1, B4, C8, …) are cited in test comments, so keep them stable. For how the
plan started (everything in memory, adapter-only), see the version from #81 in git history.

---

## 1. Where tests run

| Layer                                                         | Runs in                                                                                              | Trigger  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------- |
| **L1** `src/adapters/__tests__/commonTests.js` (cross-engine) | Jest (`better-sqlite3` in memory, LokiJS), Cavy on iOS + Android, Chromium (wa-sqlite)               | every PR |
| **L2** `src/adapters/__tests__/sqliteTests/` (file-backed)    | Jest (`better-sqlite3`), Cavy on iOS + Android, Chromium (wa-sqlite)                                 | every PR |
| **L3** `examples/NotesApp/maestro/`                           | NotesApp on iOS + Android, every flow in the folder (`scripts/ci-notesapp-{ios,android}-maestro.sh`) | every PR |
| **L3** `examples/NotesApp_windows/e2e/`                       | Windows NotesApp via WinAppDriver (same flows minus `delete-all`, `nested-writers`, `sync`)          | every PR |
| **L3** install-over-install                                   | `scripts/ci-notesapp-encryption-upgrade.sh` on iOS, Android, Windows                                 | every PR |

Cavy hosts are `native/iosTest` (XCTest wait 600 s) and `native/androidTest` (instrumented wait
5 min); Cavy `waitTime` is 30 s (`src/index.integrationTests.native.js`). Windows no longer runs
Cavy in CI (`examples/NotesApp_windows/index.integration.js` is a local-only host).

L1 is for anything LokiJS can also satisfy. L2 is for things only real SQLite has: files, WAL,
transactions, two connections. L3 is only for what an in-process test can't reach: cold start,
the app's real database, kill-and-relaunch, an actual upgrade.

---

## 2. Coverage by case

### Migrations

| #   | Case                                                | Where              | Status                                              |
| --- | --------------------------------------------------- | ------------------ | --------------------------------------------------- |
| M1  | Three hops v1→v2→v3→v4 in one launch                | L1                 | Done                                                |
| M2  | Same, one version per reopen                        | L1                 | Done                                                |
| M3  | File-backed migration, reopen twice, data preserved | L2 `migrations.js` | Done                                                |
| M4  | `unsafeExecuteSql` step                             | L2 `migrations.js` | Done                                                |
| M5  | `addColumns` with `isIndexed: true`, index exists   | L2 `migrations.js` | Done                                                |
| M6  | `createTable`, write/query, reopen                  | L1 + L2            | Done                                                |
| M7  | `migrationEvents.onStart` / `onSuccess`             | L2 `migrations.js` | Done                                                |
| M8  | `migrationEvents.onError`                           | L2 `migrations.js` | Done                                                |
| M9  | ~10k rows preserved across migration                | L2 `migrations.js` | Done (one table)                                    |
| M10 | Failed migration not half-applied                   | L2 `migrations.js` | Partial: throwing step + reopen, not a process kill |
| M11 | App upgrade, schema-v1 build → current, on device   | L3                 | **Not done** (§3)                                   |

### Batches

| #   | Case                                                            | Where           | Status                  |
| --- | --------------------------------------------------------------- | --------------- | ----------------------- |
| B1  | 10k create batch, findable after reopen                         | L2 `batches.js` | Done                    |
| B2  | Index drop-and-recreate path for large batches                  | L2 `batches.js` | Done (#143)             |
| B3  | 10k `destroyPermanently` batch                                  | L2 `batches.js` | Done                    |
| B4  | Mixed batch across ≥3 tables                                    | L1              | Done (small row counts) |
| B5  | Rollback leaves the JS ID cache consistent                      | L1              | Done (weaker on LokiJS) |
| B6  | 5 × 2k sequential batches                                       | L2 `batches.js` | Done                    |
| B7  | `markAsDeleted` → `getDeletedRecords` → `destroyDeletedRecords` | L1              | Done (100 rows)         |
| B8  | Empty / no-op batch                                             | L1              | Done                    |
| B9  | Large `destroyMatching`, with and without conditions            | L2 `batches.js` | Done                    |

### Concurrency

| #   | Case                                                  | Where                   | Status                                                  |
| --- | ----------------------------------------------------- | ----------------------- | ------------------------------------------------------- |
| C1  | `Promise.all` of N writes, none lost                  | L2 `concurrency.js`     | Adapter level only; `database.write` version is Phase 3 |
| C2  | Reads during a write see committed data               | L2 `concurrency.js`     | Adapter level only; `Database` work queue is Phase 3    |
| C3  | Query subscriptions while writes land                 | —                       | **Not done** (Phase 3)                                  |
| C4  | Interleaved non-awaited batch/find/query              | L2 `concurrency.js`     | Done                                                    |
| C5  | Two adapters, one file, both writing                  | L2 `concurrency.js`     | Done; 30/30 Android, 24/24 iOS green on `master`        |
| C6  | Two adapters, long write + read, no torn data         | L2 `concurrency.js`     | Done, stable                                            |
| C7  | C5 with `usesExclusiveLocking: true`                  | L2 `concurrency.js`     | Done, stable                                            |
| C8  | Rapid add / pin / delete in NotesApp                  | L3 `interaction-burst`  | Done (iOS, Android, Windows)                            |
| C9  | Nested / fire-and-forget / observer-triggered writers | L3 `nested-writers`     | Done (iOS, Android)                                     |
| P1  | Seed 100, page through, count stays 100               | L3 `pagination-seed`    | Done                                                    |
| P2  | Adds while paging; paging never inserts rows          | L3 `pagination-dynamic` | Done                                                    |

Also in L2: two wa-sqlite tabs invalidating each other's caches, and non-awaited large batches.

### Reset and cleanup

| #   | Case                                                             | Where                 | Status                                                |
| --- | ---------------------------------------------------------------- | --------------------- | ----------------------------------------------------- |
| D1  | `unsafeResetDatabase` on a file, empty and writable after reopen | L2 `cleanup.js`       | Done                                                  |
| D2  | Journal mode unchanged after reset and reopen; file doesn't grow | L2 `cleanup.js`       | **Partial**: reopen works, WAL/size not asserted (§3) |
| D3  | LocalStorage cleared by reset                                    | L2 `databaseLevel.js` | Adapter level; `Database.localStorage` is Phase 3     |
| D4  | `Database.unsafeResetDatabase` on native                         | —                     | **Not done** (Phase 3); only Jest adapters today      |
| D6  | Reopen after delete doesn't resurrect cached IDs                 | L2 `databaseLevel.js` | Done                                                  |
| D7  | 20× create-write-reset smoke                                     | L2 `cleanup.js`       | Done                                                  |
| D8  | Delete all notes in one statement                                | L3 `delete-all`       | Done                                                  |

D5 (`deleteDatabaseFile` removes sidecars) was dropped: #177 removed `deleteDatabaseFile`, and
reset happens in place on the open connection because deleting the file under other
connections is the bug #172 fixed.

Outside this inventory, L2 also covers `storeWholeNumbersAsIntegers` including an interrupted
conversion (`numbers.js`, #218) and `tablesWithLocalChanges` (`localChanges.js`). L3 also covers
cold start, kill-and-relaunch, and a sync round trip (`sync.yaml`; on web, two wa-sqlite devices
in `web-tests/sync.spec.ts`).

---

## 3. Remaining work

Each item is its own PR, with a `CHANGELOG-Unreleased.md` entry (Internal) and green
`yarn test:ios` / `yarn test:android`.

### Phase 3: a real `Database` on device (next)

Give `sqliteTests/databaseLevel.js` a `new Database({ adapter, modelClasses })` with `@field`
models on a file-backed adapter. Legacy decorators are already on in the root
`babel.config.js`, which the iOS/Android test bundle uses.

- [ ] Records written through models survive a new `Database` on the same file.
- [ ] C1: `Promise.all` of N `database.write` blocks run one at a time, and none are lost.
- [ ] C2: a reader queued after a writer sees all its batches; one queued before sees none.
- [ ] A writer that throws releases the queue; batches it already committed stay (writers
      aren't transactions).
- [ ] C3: `experimentalSubscribe`, `…WithColumns`, `…ToCount` during concurrent writes: final
      emission complete, counts never go backwards, a column update re-emits.
- [ ] D4: `Database.unsafeResetDatabase({ reapplySeed })` on a file: collections and
      `Database.localStorage` empty, old IDs not findable, writes work, reopen is empty, a
      still-subscribed query refetches to empty, `seed` reapplied (and not with
      `reapplySeed: false`).

Observer cases: wait for a condition with a timeout and assert invariants (monotonic counts,
final contents), not exact emission sequences.

### D2: WAL check after reset

Through `adapter.unsafeQueryRaw`, assert
`select journal_mode from pragma_journal_mode()` is the same before a reset, after it, and after
a reopen, and that `pragma_page_count()` after a reset matches a fresh database. Both pragmas
work through the adapter on the node engine. Expected mode per engine: native `wal`
(`native/shared/Database.cpp`), node `delete` (SQLite default), wa-sqlite `delete`.

This matters most on native, where reset is `SQLITE_DBCONFIG_RESET_DATABASE` + `VACUUM`, which
rebuilds the file, and WAL mode is stored in the file header.

### M11: app upgrade

Install a schema-v1 NotesApp, add notes, install the current build over it, then assert the
notes survive and the v1→v2→v3 migrations ran. Reuse the install, pull-DB and check steps from
`scripts/ci-notesapp-encryption-upgrade.sh`. Needs a v1 build (Q3).

### Smaller gaps (no plan to do yet)

- M10 with a real process kill mid-migration (needs L3).
- `cleanupDb` / `assertDbExists` / `assertSidecars` are node-only, so L2 files accumulate on
  developer devices. CI devices start fresh.

---

## 4. CI budget

Three green `master` runs, 2026-11-28 → 2026-11-30. Step times include building the host app.

| Job                         | Step time  | Cap                         |
| --------------------------- | ---------- | --------------------------- |
| iOS tests (`yarn test:ios`) | 434–475 s  | XCTest wait 600 s (suite)   |
| Android tests               | 303–389 s  | `BridgeTest` wait 5 min     |
| NotesApp web (wa-sqlite)    | 54–57 s    | job 20 min                  |
| NotesApp Android (Maestro)  | ~381 s     |                             |
| NotesApp iOS (Maestro)      | 869–1156 s | slowest; driver-death retry |
| Windows NotesApp            | 92–104 s   |                             |

One global timeout per suite has been enough. If a step gets within ~2 minutes of its cap,
split the native suite into core (per PR) and extended (nightly): `integrationTests.js` already
takes an array of spec functions.

---

## 5. Open questions

- **Q1.** Drop `bail: true` from `jest.config.js` so a run reports every failure, not just the
  first?
- **Q2.** WAL check on device: pragmas (above) or a native file-exists hook? Recommendation:
  pragmas. They need no native API and work on every engine.
- **Q3.** How to build schema-v1 NotesApp for M11? Precedent: the encryption upgrade selects its
  build with a build-time env var (`NITROMELONDB_ENCRYPTION`). Alternatives: a checked-in app
  variant, or a stored build artifact.
- **Q4.** Do device concurrency cases need the deterministic scheduler
  (`src/__tests__/utils/makeScheduler.js`)? `Promise.all` plus invariant assertions has been
  stable, so only if a Phase 3 case flakes.
- **Q5.** Should the node engine open file databases in WAL mode like native? Today Jest never
  exercises WAL.
- **Q6.** Should `examples/benchmark` and the large-batch cases share size constants?
