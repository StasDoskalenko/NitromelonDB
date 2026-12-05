# NitroUI example

NitromelonDB in a [NitroUI](https://nitro-ui.com) app: React without React Native. This app creates, batch-inserts, observes, and deletes notes in SQLite through the same `SQLiteAdapter` that React Native apps use. See [`nitro-ui/`](../../nitro-ui) for how it works, and [#285](https://github.com/StasDoskalenko/NitromelonDB/issues/285) for status.

iOS only for now. The Android project is the starter's, but NitromelonDB has no Android module for NitroUI yet.

## Run

Needs [Bun](https://bun.sh) and Xcode 27 (NitroUI's requirements).

```sh
# Repository root: build the library this app links to
yarn && yarn build

# Here
bun install        # links ../../dist and ../../nitro-ui, then `nitro-ui prepare`
bun run start      # dev server on :8081; press i to build and open iOS
```

Rebuild the library (`yarn build` at the root) after changing `src/`. The dev server picks up the new `dist/`. Changes to `nitro-ui/cpp/` or `native/` need a new native build (`i` again).

## e2e

```sh
maestro test maestro/notes.yaml
```

Covers add, batch add 1,000, the observed count and list, delete, persistence across an app restart, and delete all.

## Notes

- `scripts/link-local-packages.mjs` symlinks the library into `node_modules`, like the React Native example's `link:../..`. Bun's `file:` dependencies would copy the packages, which drops `nitro-ui/`'s links to `native/`, and would install their devDependencies, which pulls in React Native.
- `patches/` backports NitroUI's app bundler plugins (`bundler.plugins` in `app.json`, on NitroUI's `main`) to `nitro-ui-cli` and `nitro-ui-bundler` 0.3.0. Delete the patches and `patchedDependencies` once a NitroUI release includes it.
- Models use plain getters and setters over `_getRaw` / `_setRaw`, which is what `@text` / `@field` define. NitroUI's bundler has no decorator setting yet.
