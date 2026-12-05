# nitromelondb-nitro-ui

**Experimental.** NitromelonDB for [NitroUI](https://nitro-ui.com), Margelo's React renderer and runtime that runs without React Native. Tracking issue: [#285](https://github.com/StasDoskalenko/NitromelonDB/issues/285).

`nitromelondb` (the JavaScript library, unchanged) plus this package (its native module for NitroUI) give a NitroUI app the same database as on React Native: the same `SQLiteAdapter`, models, queries, observation, and React hooks, on the same C++ SQLite engine.

|                        | Status                                                                        |
| ---------------------- | ----------------------------------------------------------------------------- |
| iOS                    | Works (simulator-tested with [`examples/NitroUIApp`](../examples/NitroUIApp)) |
| Android                | Not yet                                                                       |
| Encryption (SQLCipher) | Not yet. The system SQLite is used.                                           |
| Published to npm       | Not yet. Use it from this repository.                                         |

## How it fits together

NitroUI runs **Nitro v1** in its `bare` environment (`nitro-core`). NitromelonDB's React Native module is built on `react-native-nitro-modules` 0.x. The two hosts share everything below the Nitro bindings:

```
nitromelondb (JS, unchanged)
   └─ nitro/index ──► React Native: react-native-nitro-modules 0.x ─► native/nitro/  (Nitro 0.x HybridObjects)
                  └─► NitroUI:      this package, src/nitromelon.ts ─► nitro-ui/cpp/  (Nitro v1 HybridObjects)
                                                                           │
                         native/shared/ (SQLite engine) ◄──────────────────┘ both
```

- `src/Nitromelon.nitro.ts`: the Nitro v1 spec. It has the same methods as `../src/nitro/Nitromelon.nitro.ts`, with `Record<string, …>` in place of `AnyMap`, which Nitro v1 doesn't have.
- `cpp/`: the Nitro v1 HybridObjects, including the raw-JSI fast paths (`queryJSI`, `batchJSI`, …).
- `shared`, `vendor`, `ios`: links to `../native/shared`, `../native/vendor`, `../native/ios/NitromelonDB`. The engine and the iOS platform layer are the same files the React Native build compiles.
- `Package.swift`: the SwiftPM target that the NitroUI CLI links into the app.
- `bundler.js`: a Rolldown plugin for NitroUI's bundler (see below).

## Using it in a NitroUI app

1. Depend on `nitromelondb` and `nitromelondb-nitro-ui`. The NitroUI CLI links native modules from app dependencies whose `nitro.json` says `"environment": "bare"`.
2. Add the bundler plugin to `app.json`:

   ```json
   { "bundler": { "plugins": ["nitromelondb-nitro-ui/bundler"] } }
   ```

3. Use NitromelonDB as usual:

   ```ts
   import { Database } from 'nitromelondb'
   import SQLiteAdapter from 'nitromelondb/adapters/sqlite'

   const adapter = new SQLiteAdapter({ schema, dbName: 'myapp' })
   export const database = new Database({ adapter, modelClasses: [Note] })
   ```

### What the bundler plugin does

NitroUI bundles with Rolldown, which doesn't know React Native's platform files. For `nitromelondb` it:

1. Prefers `x.native.js` over `x.js` inside the library, in Metro's order.
2. Swaps the library's `nitro/index` for `src/nitromelon.ts`, which creates the HybridObject from this module.
3. Resolves `react` from the app, so there's one copy.
4. Gives the app's `nitromelondb` imports an ESM facade, so `import SQLiteAdapter from 'nitromelondb/adapters/sqlite'` works. NitroUI apps are `"type": "module"`, and for those Rolldown follows Node: a default import of the library's CommonJS output would be the whole `module.exports`.

App bundler plugins (`bundler.plugins` in `app.json`) are on NitroUI's `main` branch, and `nitro-ui-cli@0.3.0` doesn't have them yet. Until a release includes them, the example applies them with a Bun patch (`examples/NitroUIApp/patches/`).

## Development

```sh
bun install       # nitro-core and nitrogen, pinned to NitroUI's version
bun run specs     # regenerate nitrogen/generated after changing the spec
bun run typecheck
```

The NitroUI CLI also runs Nitrogen for this module on `prepare`. `nitro-core` must match the NitroUI SDK's pinned version exactly, or `prepare` fails and says which version to use.

Keep `cpp/` in step with `../native/nitro/` (the React Native twin). The raw-JSI helpers are duplicated for now. They move into one shared file when the React Native module moves to Nitro v1 and the 0.x adapter goes away.
