# Plan: expand end-to-end / on-device test coverage

Status (re-audited 2026-12-02 against `master` @ `14758ac5`): **L1/L2 adapter coverage done and
stable on device. L3 Maestro flows run on every PR (iOS + Android), Windows has WinAppDriver
equivalents. `deleteDatabaseFile` was removed (#177), so D5 no longer applies. Remaining:
`Database`/writers/observers on device (Phase 3), D2 WAL check after reset, M11 app-upgrade
flow.**
Owner: TBD
Scope: more migration, batch, concurrency and cleanup coverage running against **real
native SQLite** on iOS, Android and Windows — not just Jest with `better-sqlite3`.

---

## 0. Implemented vs remaining

Verified against the tree and recent CI runs, not against earlier checkboxes. The previous
audit (2026-08-21, #81) is superseded. 171 commits landed between the two.

### Where each layer runs today

| Layer                                              | Runs in                                                                                                                                                                                          | Trigger  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| L1 `commonTests.js`                                | Jest (`better-sqlite3`, in memory), Jest (LokiJS), Cavy on iOS (`native/iosTest`), Cavy on Android (`native/androidTest`), Chromium (wa-sqlite, `examples/NotesApp/web-tests/wa-sqlite.spec.ts`) | every PR |
| L2 `sqliteTests/`                                  | Jest (`better-sqlite3`, file-backed), Cavy on iOS, Cavy on Android, Chromium (wa-sqlite)                                                                                                         | every PR |
| L3 Maestro (`examples/NotesApp/maestro/`)          | NotesApp iOS (Maestro), NotesApp Android (Maestro): **every flow in the folder**                                                                                                                 | every PR |
| L3 WinAppDriver (`examples/NotesApp_windows/e2e/`) | Windows NotesApp                                                                                                                                                                                 | every PR |
| L3 install-over-install                            | `scripts/ci-notesapp-encryption-upgrade.sh` on iOS, Android, Windows                                                                                                                             | every PR |

Windows no longer runs the Cavy suite in CI. `examples/NotesApp_windows/index.integration.js` is
an optional local host. Windows coverage is the NotesApp UI flows plus the encryption upgrade.

### Done

| Item                                                                                                                                                                                    | Where                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS XCTest wait **600s**, Android **5 min**, Cavy `waitTime` **30s**                                                                                                                    | `BridgeTests.swift`, `BridgeTest.kt`, `src/index.integrationTests.native.js`                                                                                    |
| L2 harness + modules wired into Jest and the native/web `integrationTest.js`                                                                                                            | `src/adapters/__tests__/sqliteTests/`                                                                                                                           |
| M1, M2, M6                                                                                                                                                                              | `commonTests.js`                                                                                                                                                |
| M3, M4, M5, M7, M8, M9, M10                                                                                                                                                             | `sqliteTests/migrations.js` (M10 is a throwing step + reopen, not a process kill)                                                                               |
| B1, B2, B3, B6                                                                                                                                                                          | `sqliteTests/batches.js`. B2 since #143: asserts `drop index` is sent only when a batch is at least as big as the table, and that indices still work afterwards |
| B4, B5, B7, B8                                                                                                                                                                          | `commonTests.js` (B4 small row counts, B7 100 rows)                                                                                                             |
| Large `destroyMatching`, conditional and unconditional                                                                                                                                  | `sqliteTests/batches.js` (#143 and later)                                                                                                                       |
| C1, C2, C4, C5, C6, C7 (adapter-level) + non-awaited large batches + two wa-sqlite tabs invalidating caches                                                                             | `sqliteTests/concurrency.js`                                                                                                                                    |
| C5–C7 flake check                                                                                                                                                                       | Last 30 `master` CI runs (2026-11-21 → 2026-12-03): **Android tests 30/30 passed, iOS tests 24/24 passed** (6 cancelled, 0 failed)                              |
| D1, D7                                                                                                                                                                                  | `sqliteTests/cleanup.js`, file-backed `unsafeResetDatabase`                                                                                                     |
| D3 (adapter LocalStorage), D6                                                                                                                                                           | `sqliteTests/databaseLevel.js`                                                                                                                                  |
| `storeWholeNumbersAsIntegers` incl. interrupted conversion (#218)                                                                                                                       | `sqliteTests/numbers.js`                                                                                                                                        |
| `tablesWithLocalChanges`                                                                                                                                                                | `sqliteTests/localChanges.js`                                                                                                                                   |
| NotesApp schema v3 (`pinned` + used `sort_order`), `Q.take` pagination, `testID`s, Expo dev menu off                                                                                    | `examples/NotesApp/`                                                                                                                                            |
| Maestro flows, all in per-PR CI: cold-start, add-pin-delete, kill-and-relaunch, interaction-burst (C8), pagination-seed (P1), pagination-dynamic (P2), delete-all, nested-writers, sync | `examples/NotesApp/maestro/`, run by `scripts/ci-notesapp-{ios,android}-maestro.sh`                                                                             |
| iOS Maestro driver deaths retried once with a fresh driver (#240)                                                                                                                       | `scripts/ci-notesapp-ios-maestro.sh`                                                                                                                            |
| Windows UI equivalents: cold-start, add-pin-delete, kill-and-relaunch, interaction-burst, pagination-seed, pagination-dynamic                                                           | `examples/NotesApp_windows/e2e/`                                                                                                                                |
| On-device sync round trip against the reference server                                                                                                                                  | `maestro/sync.yaml`; web: two wa-sqlite devices syncing (`web-tests/sync.spec.ts`, #237)                                                                        |
| Install-over-install harness (build A → flow → pull DB off the device → build B over it)                                                                                                | `scripts/ci-notesapp-encryption-upgrade.sh` (plain ↔ encryption builds)                                                                                         |
| Phase 0 wall times                                                                                                                                                                      | §6 (measured from CI, 2026-11-28 → 2026-11-30)                                                                                                                  |

### Partial

| Item                                          | Reality                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Database` / writers on device                | No `new Database()` in `sqliteTests/`. The only on-device `Database.write` coverage is L3: NotesApp itself, and `maestro/nested-writers.yaml` (in-app checks in `src/nestedWriterChecks.ts`: nested writers throw instead of deadlocking, independent / fire-and-forget / observer-triggered writers still queue). No assertion on `Promise.all` of writers, reader/writer ordering, or a throwing writer releasing the queue |
| D2 (WAL/SHM after reset)                      | Reopen-and-write only. `assertSidecars()` is never called and is node-only. See D3 below for how to check it on device                                                                                                                                                                                                                                                                                                        |
| D4 (`Database.unsafeResetDatabase` on native) | Only the adapter reset is tested on device. `ErrorAdapter` swap, pending-work abort, cache clear, `resetObservablesCache` and seed reapply are tested only against Jest adapters                                                                                                                                                                                                                                              |
| Device cleanup                                | `cleanupDb()` / `assertDbExists()` / `assertSidecars()` are no-ops on device. CI simulators/emulators start fresh, so files from L2 cases only accumulate on developer devices                                                                                                                                                                                                                                                |
| M10                                           | Throwing migration step + reopen. No process kill mid-migration                                                                                                                                                                                                                                                                                                                                                               |

### Not done

| Item                      | Notes                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| C3                        | `experimentalSubscribeWithColumns` (and `experimentalSubscribe` / `…ToCount`) while concurrent writes land, on real SQLite    |
| M11                       | No schema-v1 NotesApp build, no install-over-install schema flow. The encryption upgrade script has the mechanism; see **D4** |
| D2 drop Jest `bail: true` | Still `true` in `jest.config.js` (**D2**)                                                                                     |
| Core/extended sharding    | Not needed yet; see §6                                                                                                        |

### No longer applies

| Item                                              | Why                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D5 `deleteDatabaseFile` removes db + sidecars     | #177 removed `deleteDatabaseFile` on every platform: it had no callers, and the three implementations disagreed. `unsafeResetDatabase` resets in place on the open connection (`native/shared/Database.cpp`) because deleting the file under other connections is the bug #172 fixed in the Node adapter. The cleanup test that was named after it was renamed |
| iOS sidecar unlink in `deleteDatabaseFile`        | Same                                                                                                                                                                                                                                                                                                                                                           |
| Native file-exists hook for `cleanupDb` on device | Was planned as part of the `deleteDatabaseFile` work. Without that API, prefer the pragma checks in **D3**                                                                                                                                                                                                                                                     |

---

## 1. Goal

Today the on-device suite is a single adapter-level spec list that runs almost entirely
against **in-memory** databases and never touches `Database`, writers, or observers. That
leaves the parts of NitromelonDB most likely to break on a real device — file-backed
databases, WAL sidecars, multi-hop migrations, large batches, interleaved reads and writes,
and database teardown — effectively untested outside of mocks.

(That was the state when the plan started. File-backed L2 now covers most of it; §0 has the
current gaps.)

The goal is to raise on-device coverage in four specific areas the maintainer called out:

1. **Migrations** — multiple sequential migrations, verifying each one actually applied
   (columns, indices, tables, `user_version`, data preserved), on a real file, across reopen.
2. **Batches** — large and mixed add/remove batches, transactional rollback, and the JS-side
   record-ID cache staying consistent with the database afterwards.
3. **Concurrency** — interleaved reads and writes, `Database.write` queueing under load,
   observers firing correctly while writes land, and two adapters on the same file.
4. **Database cleanup** — `unsafeResetDatabase` on a file-backed database, `-wal`/`-shm`
   sidecar handling, and LocalStorage/observer state after teardown.

Non-goals: replacing Jest unit tests, adding a second reference app, and performance
benchmarking (that's `examples/benchmark` and `perf-ios.yml`).

---

## 2. Where the tests stood **before this work**

Historical baseline that motivated the plan. Much of it is **no longer true**; §0 is the
current state. Kept so the original gaps stay readable.

### 2.1 One spec list, five consumers

`src/adapters/__tests__/commonTests.js` exports an array of `[name, testFn]` pairs. It was
consumed by:

| Consumer                                                                       | Runner              | Engine                           |
| ------------------------------------------------------------------------------ | ------------------- | -------------------------------- |
| `src/adapters/sqlite/test.js`                                                  | Jest                | `better-sqlite3`, in-memory      |
| `src/adapters/lokijs/test.js`                                                  | Jest                | LokiJS                           |
| `src/adapters/sqlite/integrationTest.js` → `src/__tests__/integrationTests.js` | Cavy                | Nitro / native SQLite on iOS     |
| same                                                                           | Cavy                | Nitro / native SQLite on Android |
| same                                                                           | Cavy + WinAppDriver | Nitro / native SQLite on Windows |

(Today: Windows dropped out, Chromium/wa-sqlite came in. See §0.)

So **one new case in `commonTests.js` runs in five places at once**. That is excellent
leverage and the main reason this plan is cheap — but it also means every case must either
work on LokiJS or be explicitly guarded (`AdapterClass.name === 'LokiJSAdapter'`), and
every case costs runtime on every device job.

### 2.2 How the native suite is driven

- `src/index.integrationTests.native.js` registers a Cavy `Tester` (`startDelay={500}`,
  `waitTime={30000}`) as the app root and reports through `BridgeTestReporter`.
- **iOS**: host app is `native/iosTest` (`WatermelonTester`), driven by XCTest
  (`native/iosTest/WatermelonTesterTests/BridgeTests.swift`) with a **600-second**
  `wait(for:timeout:)` (raised in Phase 0 from 100s).
- **Android**: host app is `native/androidTest`, driven by an instrumented test
  (`native/androidTest/.../BridgeTest.kt`) with a **5-minute** wait.
- **Windows** (then): `examples/NotesApp_windows` swapped `index.js` for
  `index.integration.js` in CI. Today CI drives the NotesApp UI instead.
- Cavy `waitTime` in `src/index.integrationTests.native.js` is **30s** (raised from 4s).

### 2.3 Almost everything ran in memory

`integrationTest.js` builds every adapter with
`file:testdb${Math.random()}?mode=memory&cache=shared`, and `SQLiteAdapter._getName`
defaults to the same shape under `NODE_ENV=test`. Exactly one case — `can actually save and
read from file system` — used a real file. (L2 cases now create their own file-backed
adapter; the outer in-memory adapter in the L2 loop is an unused leftover.)

Consequences then: on-device tests never exercised WAL (`pragma journal_mode = WAL` is set
only for on-disk databases, `native/shared/Database.cpp`), never produced `-wal`/`-shm`
sidecars, and never tested a database that survives the adapter that created it.

### 2.4 The native suite is adapter-level only

`src/__tests__/integrationTests.js` is `[SQLiteAdapterTest]`. Nothing above the adapter —
`Database`, `Collection`, `Model`, writers/readers, `Query`, observation — runs against
native SQLite in that suite. **Still true**; see Phase 3.

### 2.5–2.7 Migration, batch, concurrency and cleanup coverage before this work

- Migrations: v3 → v5 with an out-of-range step, empty migrations, reset when newer, reset when
  no migrations, error on failure. Missing: 3+ hops, `unsafeExecuteSql`, indexed columns,
  `migrationEvents`, data volume, anything file-backed.
- Batches: mixed, transactional, sync-like flow. Missing: anything large, many tables, ID
  cache after rollback.
- Concurrency: only `queues actions correctly`. Nothing with two adapters on one file.
- Cleanup: in-memory `unsafeResetDatabase` only. `Database.unsafeResetDatabase` teardown
  tested only against a mock adapter in `src/Database/test.js`. `deleteDatabaseFile` was
  unimplemented on Android and a no-op on Windows (it was later removed, #177).

---

## 3. Design

### 3.1 Three layers, not one

| Layer                                      | Vehicle                                                                                  | What belongs here                                                                                                                         | Cost                            |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **L1 — adapter, cross-engine**             | `commonTests.js`                                                                         | Anything LokiJS can also satisfy: migration semantics, batch semantics, ordering.                                                         | ~free, runs in every consumer   |
| **L2 — adapter + `Database`, SQLite-only** | spec modules under `src/adapters/__tests__/sqliteTests/`                                 | File-backed databases, WAL, large batches, writer/reader concurrency, reset/teardown, `Database`-level scenarios.                         | Jest + iOS + Android + Chromium |
| **L3 — app, black-box**                    | Maestro flows against `examples/NotesApp`, WinAppDriver tests against `NotesApp_windows` | Only what an in-process test cannot reach: cold start, real app-Documents database, kill-and-relaunch persistence, a genuine app upgrade. | per-PR today (see §6)           |

L2 is a separate module rather than more `commonTests.js` cases because most of it is
inexpressible or meaningless on LokiJS (files, WAL, transactions, native concurrency).

### 3.2 L2 file layout

```
src/adapters/__tests__/
  commonTests.js
  sqliteTests/
    index.js                aggregates and exports [name, fn][] like commonTests
    helpers.js              file-db naming, reopen, (node-only) file assertions
    migrations.js
    batches.js
    concurrency.js
    cleanup.js
    databaseLevel.js        today: adapter LocalStorage + ID cache. Phase 3: real Database
    localChanges.js
    numbers.js
    destroyAll.benchmark.js not in index.js; run on demand
```

Placing these under `__tests__/` keeps them out of the published package
(`scripts/source-files.mjs`), out of the "implementation files must be TypeScript" lint rule,
and out of Jest's `testMatch` (they're consumed by `src/adapters/sqlite/test.js` and
`src/adapters/sqlite/integrationTest.js`, not run alone).

### 3.3 Real-file harness

- `fileDbName(platform)` — `.tmp/<name>.db` on node, a bare `<name>.db` on device (resolved by
  `platform::resolveDatabasePath` into Documents / LocalFolder).
- `createFileAdapter` / `openFileAdapter` / `reopen` (`testClone`): re-run `initialize()` and
  the migration path against a real file. Not a process restart (that's L3).
- `cleanupDb`, `assertDbExists`, `assertSidecars`: node-only (`fs`). On device there is no file
  API in the bundle, and `deleteDatabaseFile` is gone. See **D3**.

Each L2 case uses a unique database name.

### 3.4 Concurrency: what is actually testable

- **Nitro calls are synchronous on the JS thread** (`src/nitro/Nitromelon.nitro.ts`). Two JS
  callers cannot be inside the adapter at the same time. JS-level "concurrency" means
  **interleaving and ordering**: non-awaited calls, `Promise.all` over writers, reads issued
  while a writer block is mid-flight, observers emitting between batches. At the `Database`
  level that is `Database._workQueue`, which L2 does not yet exercise on device.
- **True parallelism** requires two connections to the same file (two `SQLiteAdapter`
  instances, done in C5–C7) or a second process (L3). Multi-connection cases assert _no
  corruption and no lost writes_, not specific interleavings.

### 3.5 Reusing the Notes apps

- The L1/L2 suite stays in the dedicated `native/iosTest` / `native/androidTest` hosts, which
  give native pass/fail reporting through XCTest / instrumented tests.
- `NotesApp` is the L3 host on iOS/Android (Maestro), `NotesApp_windows` on Windows
  (WinAppDriver). Schema **v3** (v1→v2 `pinned`, v2→v3 `sort_order`), create / pin / delete,
  `Q.take` pagination, `testID`s, Expo dev menu disabled on launch.

---

## 4. Test inventory

Status as of the audit in §0. `L1` = `commonTests.js`, `L2` = `sqliteTests/`, `L3` = NotesApp
UI flows.

### 4.1 Migrations

| #   | Case                                                       | Layer | Status                                                                                 |
| --- | ---------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------- |
| M1  | Three sequential hops v1→v2→v3→v4 in one launch            | L1    | **Done**                                                                               |
| M2  | Same, one version per `reopen`/`testClone`                 | L1    | **Done**                                                                               |
| M3  | File-backed migration, reopen twice, data preserved        | L2    | **Done**                                                                               |
| M4  | `unsafeExecuteSql` step in a real migration                | L2    | **Done**                                                                               |
| M5  | `addColumns` + `isIndexed: true`, index in `sqlite_master` | L2    | **Done**                                                                               |
| M6  | `createTable` then write/query then reopen                 | L1    | **Done** (also in L2)                                                                  |
| M7  | `migrationEvents.onStart` / `onSuccess`                    | L2    | **Done**                                                                               |
| M8  | `migrationEvents.onError` when a step fails                | L2    | **Done**                                                                               |
| M9  | ~10k rows preserved across migration                       | L2    | **Done** (one table)                                                                   |
| M10 | Interrupted migration not half-applied                     | L2    | **Partial** — throwing step + reopen, not a process kill                               |
| M11 | App upgrade, schema-v1 build → current, on device          | L3    | **Not done** — mechanism exists (encryption upgrade script); needs a v1 build (**D4**) |

### 4.2 Batches

| #   | Case                                                            | Layer | Status                                                              |
| --- | --------------------------------------------------------------- | ----- | ------------------------------------------------------------------- |
| B1  | Large create batch (10k), findable after reopen                 | L2    | **Done**                                                            |
| B2  | Large batch / index drop-and-recreate path                      | L2    | **Done** (#143: when indices are dropped, and that they still work) |
| B3  | Large delete batch (10k `destroyPermanently`)                   | L2    | **Done**                                                            |
| B4  | Mixed batch across ≥3 tables                                    | L1    | **Partial** — small row counts                                      |
| B5  | Rollback leaves JS ID cache consistent                          | L1    | **Done** (weaker on LokiJS)                                         |
| B6  | Sequential 5 × 2k batches                                       | L2    | **Done**                                                            |
| B7  | `markAsDeleted` → `getDeletedRecords` → `destroyDeletedRecords` | L1    | **Partial** — 100 rows                                              |
| B8  | Empty / no-op batch                                             | L1    | **Done**                                                            |
| B9  | Large `destroyMatching`, with and without conditions            | L2    | **Done** (added after the plan)                                     |

### 4.3 Concurrency

| #   | Case                                                  | Layer | Status                                                        |
| --- | ----------------------------------------------------- | ----- | ------------------------------------------------------------- |
| C1  | `Promise.all` of N writes, final count exact          | L2    | **Partial** — `adapter.batch`, not `database.write`           |
| C2  | Reads during a write see committed data               | L2    | **Partial** — adapter queue, not `Database._workQueue`        |
| C3  | `experimentalSubscribeWithColumns` while writes land  | L2    | **Not done**                                                  |
| C4  | Interleaved non-awaited batch/find/query              | L2    | **Done**                                                      |
| C5  | Two adapters, one file, both writing                  | L2    | **Done**, stable (§0)                                         |
| C6  | Two adapters, long write + read, no torn data         | L2    | **Done**, stable                                              |
| C7  | C5 with `usesExclusiveLocking: true`                  | L2    | **Done**, stable                                              |
| C8  | NotesApp rapid add / pin / delete                     | L3    | **Done** — `interaction-burst`, per-PR on iOS/Android/Windows |
| C9  | Nested / fire-and-forget / observer-triggered writers | L3    | **Done** — `nested-writers` (iOS/Android)                     |
| P1  | Seed 100, `Q.take` pages, count stays 100             | L3    | **Done** — `pagination-seed`, per-PR                          |
| P2  | Dynamic adds; Load more does not insert               | L3    | **Done** — `pagination-dynamic`, per-PR                       |

### 4.4 Database cleanup

| #   | Case                                                                                           | Layer | Status                                                         |
| --- | ---------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------- |
| D1  | `unsafeResetDatabase` on a file, empty + writable after reopen                                 | L2    | **Done**                                                       |
| D2  | Journal mode unchanged after reset and reopen; file doesn't grow                               | L2    | **Partial** — reopen works, nothing asserted about WAL or size |
| D3  | LocalStorage cleared by reset                                                                  | L2    | **Done** at adapter level; `Database.localStorage` not covered |
| D4  | `Database.unsafeResetDatabase` on native (ErrorAdapter, pending work, caches, observers, seed) | L2    | **Partial** — adapter reset only                               |
| D5  | `deleteDatabaseFile` removes db + sidecars                                                     | —     | **No longer applies** (#177)                                   |
| D6  | Reopen after delete does not resurrect cached IDs                                              | L2    | **Done**                                                       |
| D7  | 20× create-write-reset smoke                                                                   | L2    | **Done** (doesn't measure handles)                             |
| D8  | Delete all notes in one statement on device                                                    | L3    | **Done** — `delete-all`                                        |

---

## 5. Phases

Each phase independently mergeable, with a `CHANGELOG-Unreleased.md` entry (Internal
section) and green CI.

### Phase 0 — Headroom and harness ✅

- [x] XCTest timeout 100s → 600s, Cavy `waitTime` 4s → 30s.
- [x] Record native-suite wall times (§6).
- [x] Timeout strategy (**D1**): in practice one global timeout per suite, and it has held at
      today's sizes. Revisit if a step gets within ~2 minutes of its cap.
- [x] `sqliteTests/` with `index.js` + `helpers.js`, wired into Jest and `integrationTest.js`.
- [x] File-database harness.

### Phase 1 — Migrations

- [x] M1, M2, M6 in `commonTests.js`.
- [x] M3, M4, M5, M7, M8, M9, M10 in `sqliteTests/migrations.js`.
- [x] NotesApp schema v3 (`sort_order`) with a second migration, used in the list query.

### Phase 2 — Batches ✅

- [x] B4, B5, B7, B8 in `commonTests.js`.
- [x] B1, B2, B3, B6 (+ large `destroyMatching`) in `sqliteTests/batches.js`.

### Phase 3 — `Database`-level coverage on device (next)

Adapter-level C1, C2, C4–C7 are done and stable. What's left is everything above the adapter.
Plan: give `databaseLevel.js` a real `Database` with `@field` models on a file-backed adapter
(legacy decorators are already on in the root `babel.config.js`, which the native test bundle
uses; Windows doesn't bundle this suite any more, so its Metro config isn't affected).

- [x] Adapter-level C1, C2, C4, C5, C6, C7.
- [x] C5–C7 flake-free over many CI runs (§0).
- [ ] Records written through models survive a new `Database` on the same file.
- [ ] C1: `Promise.all` of N `database.write` blocks, serialized (never two at once), none lost.
- [ ] C2: a reader queued behind a writer sees all of its batches; one queued before sees none.
- [ ] A writer that throws releases the queue; batches it already committed stay (writers
      aren't transactions).
- [ ] C3: `experimentalSubscribe` / `…WithColumns` / `…ToCount` during concurrent writes:
      final emission complete, counts never go backwards, a column update re-emits.
- [ ] D4: `Database.unsafeResetDatabase` on a file — collections and `Database.localStorage`
      empty, old IDs not findable, writes work, reopen empty, a still-subscribed query
      refetches to empty (`resetObservablesCache`), `seed` reapplied (and not with
      `{ reapplySeed: false }`).

### Phase 4 — Cleanup

- [x] D1, D7 file-backed reset smoke.
- [x] D3 adapter `setLocal` cleared on reset; D6 stale ID after destroy + clone.
- [x] ~~`deleteDatabaseFile` on Android/Windows/iOS, D5~~ — removed in #177; reset stays in
      place.
- [ ] D2 via pragmas (**D3**): `select journal_mode from pragma_journal_mode()` through
      `unsafeQueryRaw` (verified to work on the node engine) is the same before a reset, after
      it, and after a reopen; `pragma_page_count()` after a reset matches a fresh database.
      Expected modes differ per engine: native opens files with `wal` (`Database.cpp`), the
      node engine leaves SQLite's default `delete`, wa-sqlite sets `DELETE`. Worth doing on
      native specifically: reset there is `SQLITE_DBCONFIG_RESET_DATABASE` + `VACUUM`, which
      rebuilds the file, and WAL mode lives in the file header.

### Phase 5 — L3: NotesApp black-box flows

Contract for pagination flows (easy to get wrong):

- Seed **100** notes. Newest on screen is `Note #100` (`sort_order` descending).
- List query is `Q.take(page * 20)` plus sorts. **Load more only increments `page`.**
- `experimentalSubscribeToCount` drives the subtitle. Load more must **not** change the count.
- Query operators are `Q.skip` / `Q.take`, never `Q.limit`.
- Unsubscribe every subscription. Do not subscribe to the full list and a page at the same time.
- Disable the Expo dev menu / FAB / onboarding overlay (`showMenuAtLaunch: false`) or Maestro
  will tap the overlay instead of the app.
- Always `cd examples/NotesApp` before `maestro test`. Reuse Metro on port 8081 if it is already up.

- [x] `testID`s, schema v3 `sort_order` in the query, Load more = `Q.take` only.
- [x] Flows: cold-start, add-pin-delete, kill-and-relaunch, interaction-burst, pagination-seed,
      pagination-dynamic, delete-all, nested-writers, sync.
- [x] In CI: per-PR on iOS and Android (every flow in `maestro/`), Windows equivalents via
      WinAppDriver. iOS driver deaths retried once (#240).
- [ ] M11: schema-v1 build, install, add notes, install the current build over it, assert the
      notes survive and the v1→v2→v3 migrations ran. Reuse the encryption upgrade script's
      install / pull-DB / check steps (`scripts/ci-notesapp-encryption-upgrade.sh`).

---

## 6. CI impact

Measured on three green `master` runs (2026-11-28 → 2026-11-30). Step times include building
the test host, so they are upper bounds for the suite itself.

| Job                        | Step that runs the suite                   | Step time  | Cap                                              | Notes                                                |
| -------------------------- | ------------------------------------------ | ---------- | ------------------------------------------------ | ---------------------------------------------------- |
| JavaScript tests           | Jest                                       | job ~2 min | —                                                | `bail: true` (**D2**)                                |
| iOS tests                  | `yarn test:ios` (build + XCTest/Cavy)      | 434–475 s  | XCTest wait 600 s (suite only); job 90 min       | comfortable                                          |
| Android tests              | `run tests` (build + instrumented/Cavy)    | 303–389 s  | `BridgeTest` wait 5 min (suite only); job 60 min | comfortable                                          |
| NotesApp web (wa-sqlite)   | Playwright, incl. L1/L2 in Chromium        | 54–57 s    | job 20 min                                       |                                                      |
| NotesApp Android (Maestro) | all flows                                  | ~381 s     |                                                  |                                                      |
| NotesApp iOS (Maestro)     | all flows (+ one retry if the driver dies) | 869–1156 s |                                                  | slowest e2e job; the one failure in the last 30 runs |
| Windows NotesApp           | WinAppDriver flows                         | 92–104 s   |                                                  |                                                      |

L3 ended up per-PR rather than nightly: the app builds run in their own jobs, so a flaky flow
re-runs only the tests. Phase 3 adds a few small file-backed cases and should not move these
numbers. If the native suite outgrows its budget, shard it: `integrationTests.js` already
takes an array of spec functions, so a "core" (per-PR) and "extended" (nightly) split is a
small change plus an env flag.

---

## 7. Risks

| Risk                                                             | Mitigation                                                                                                                                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Phase 3 observer test is timing-sensitive on device            | Wait for a condition (final count) with a timeout, assert invariants (monotonic counts, final contents) rather than exact emission sequences                            |
| `Database`-level tests pull more of `src` into the native bundle | iOS/Android bundle from the repo root with the root Babel config; Windows no longer bundles the suite. Verify with `yarn test:ios` / `yarn test:android` before merging |
| Multi-connection cases (C5–C7) flake                             | Stable over 30 runs; keep asserting invariants, gate per platform with a comment rather than delete                                                                     |
| Large-batch cases slow the device jobs                           | Current step times leave headroom (§6); shard if needed                                                                                                                 |
| Files from L2 cases pile up on developer devices                 | CI devices start fresh; reset-in-place cases leave small empty files. Accept, or reset at the end of each case                                                          |
| iOS Maestro is the flakiest job                                  | Driver-death retry (#240); diagnostics uploaded on failure                                                                                                              |
| M11 upgrade flow is fiddly and could rot                         | Build on the encryption upgrade script, which already runs per-PR on three platforms                                                                                    |

---

## 8. Decisions

Settled in practice:

- **D1.** One global timeout per native suite (600 s iOS, 5 min Android). No per-case timeouts
  were needed; the measured step times (§6) leave headroom. Revisit if a step gets near its cap.
- **D5.** Maestro for iOS/Android, WinAppDriver for Windows. In per-PR CI.

Still open:

- **D2.** Drop `bail: true` from `jest.config.js` so a run reports every failure, not just the
  first?
- **D3.** Sidecar/WAL checks on device: pragma-based (`journal_mode`, `page_count`) through
  `unsafeQueryRaw`, or a native file-exists hook? **Recommendation: pragmas.** They need no
  native API and work on every engine. The hook's main use was cleanup alongside
  `deleteDatabaseFile`, which no longer exists.
- **D4.** How to get a schema-v1 NotesApp build for M11. The encryption upgrade picks its
  build with an env var read at build time (`NITROMELONDB_ENCRYPTION`), which is the precedent
  for a build-time flag that selects the v1 schema with no migrations. Alternatives: a checked-in
  second app variant, or a stored build artifact.
- **D6.** Do the concurrency cases need a deterministic scheduler (`src/__tests__/utils/makeScheduler.js`)
  on device? So far `Promise.all` + invariant assertions has been stable; keep it unless a
  Phase 3 case flakes.

---

## 9. Open questions

- Should the native suite run a real `Database` (Phase 3), or is that scope creep for an
  "adapter integration" suite? NotesApp and `nested-writers` cover some of it at L3, but
  ordering, observer and reset semantics are still asserted only in Jest.
- ~~On-device sync round trip~~ — covered at L3: `maestro/sync.yaml` against the reference
  server, and two wa-sqlite devices syncing in `web-tests/sync.spec.ts`.
- Should `examples/benchmark` and the large-batch cases share size constants, so a performance
  regression shows up in both places consistently?
- Should the node engine also open file databases in WAL mode, like native? Today it stays in
  SQLite's default `delete` mode, so Jest never exercises WAL.
