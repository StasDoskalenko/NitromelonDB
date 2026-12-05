### Highlights

### BREAKING CHANGES

### Deprecations

### New features

- Experimental: NitroUI support (React without React Native), iOS only ([#285](https://github.com/StasDoskalenko/NitromelonDB/issues/285)). The new `nitro-ui/` package (`nitromelondb-nitro-ui`, not yet published) is NitromelonDB's native module for Nitro v1's `bare` environment: a Nitro v1 spec and HybridObjects over the same C++ engine (`native/shared`), a SwiftPM `Package.swift`, and a Rolldown plugin that lets NitroUI's bundler load the unchanged library. `examples/NitroUIApp` creates, batch-inserts, observes, and deletes notes on the iOS simulator. React Native builds are unaffected

### Fixes

- The native SQLite dispatcher checks for Hermes with `globalThis.HermesInternal` instead of React Native's `global` alias, so it also runs on Hermes hosts without `global` (NitroUI). It threw `ReferenceError: Property 'global' doesn't exist` on the first query there

### Performance

### Changes

### Internal

- Build: the library's Babel config uses `@babel/plugin-transform-*` in place of seven deprecated `@babel/plugin-proposal-*` plugins (class-properties, json-strings, nullish-coalescing-operator, object-rest-spread, optional-chaining, private-methods, unicode-property-regex), with the same options. Babel's newer transforms emit slightly tighter optional chaining in `dist/` (fewer temporaries, `a == null || a.f()` for calls whose value is unused), same behavior. The root lockfile moves Metro from 0.87.0 to 0.87.3, which no longer depends on `image-size` (CVE-2025-71329 / GHSA-5p2g-fcmc-qvqq). Dev-only: none of these are runtime dependencies of the published package
- Build: the root `Gemfile` (CocoaPods for the iOS test app and CI) moves Active Support from 7.2.3.2 to 8.0.5.2, the patched release for GHSA-8474-xrp6-wh69 / CVE-2026-126080 (a DoS in `safe_constantize`, which CocoaPods doesn't call with untrusted input). `cocoapods-core` 1.17.0 still caps Active Support below 8, so the Gemfile lifts that cap with Bundler 4.1's `override` until a CocoaPods release includes CocoaPods/Core#790. The lockfile is now bundled with Bundler 4.1.1 (older Bundlers switch to it on `bundle install`), and the Gemfile asks for Ruby 3.2+, which Bundler 4 already needed. `pod install` produces the same Pods tree as before
- Build: the root, `docs-website`, sync-server, and example lockfiles move off the open Dependabot advisories for build tooling. `tar` goes from 7.5.x to 8.1.0: it only comes in through the node-gyp that Yarn adds to build better-sqlite3, and node-gyp 13.1.0 still asks for tar 7, so `.yarn/patches/node-gyp-npm-13.1.0-tar8.patch` applies upstream nodejs/node-gyp#3396 (two lines, tar 8 has no Node streams) until a node-gyp release includes it; the Node headers it installs are identical to tar 7's. Also `websocket-driver` 0.7.5 → 0.8.3 (docs dev server, via SockJS), `ws` → 7.5.14 / 8.23.1, `minimatch` → 11.0.10, `glob` → 14.0.7, `node-forge` → 1.4.4, and `cross-spawn` 6.0.6 → 6.0.10 (NotesApp_windows). Dev-only: none of these are runtime dependencies of the published package
