### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [SQLite] `adapter.unsafeCloseConnection()` now closes the connection on React Native (the Nitro dispatcher). It used to fail with "Cannot run database method unsafeCloseConnection because database failed to open" (the native method is `unsafeClose`) and left the connection open, so encrypting the same database in place from another adapter later failed with `rekey_failed` ("Couldn't leave WAL mode"). As on Node, calls on a closed adapter fail and closing it again does nothing (#287, thanks [@nova28](https://github.com/nova28) for your first contribution!)
- [SQLite] Native (iOS/Android/Windows Nitro): after `unsafeCloseConnection()`, the native database object refuses every call with a `connection was closed` error instead of keeping a pointer to the closed SQLite handle, and the memory-warning handler (which runs on another thread and doesn't go through JS) no longer calls `releaseMemory()` on a closed database. Closing a database that was never opened clears its passphrase. Native-only, so rebuild the app (#290, thanks [@nova28](https://github.com/nova28)!)

### Performance

### Changes

- Native: the vendored simdjson moves from 5.1.1 to 5.3.0 (#247). Rebuild the native app

### Internal

- Build: the library's Babel config uses `@babel/plugin-transform-*` in place of seven deprecated `@babel/plugin-proposal-*` plugins (class-properties, json-strings, nullish-coalescing-operator, object-rest-spread, optional-chaining, private-methods, unicode-property-regex), with the same options. Babel's newer transforms emit slightly tighter optional chaining in `dist/` (fewer temporaries, `a == null || a.f()` for calls whose value is unused), same behavior. The root lockfile moves Metro from 0.87.0 to 0.87.3, which no longer depends on `image-size` (CVE-2025-71329 / GHSA-5p2g-fcmc-qvqq). Dev-only: none of these are runtime dependencies of the published package
- Build: the root `Gemfile` (CocoaPods for the iOS test app and CI) moves Active Support from 7.2.3.2 to 8.0.5.2, the patched release for GHSA-8474-xrp6-wh69 / CVE-2026-126080 (a DoS in `safe_constantize`, which CocoaPods doesn't call with untrusted input). `cocoapods-core` 1.17.0 still caps Active Support below 8, so the Gemfile lifts that cap with Bundler 4.1's `override` until a CocoaPods release includes CocoaPods/Core#790. The lockfile is now bundled with Bundler 4.1.1 (older Bundlers switch to it on `bundle install`), and the Gemfile asks for Ruby 3.2+, which Bundler 4 already needed. `pod install` produces the same Pods tree as before
- Build: the root, `docs-website`, sync-server, and example lockfiles move off the open Dependabot advisories for build tooling. `tar` goes from 7.5.x to 8.1.0: it only comes in through the node-gyp that Yarn adds to build better-sqlite3, and node-gyp 13.1.0 still asks for tar 7, so `.yarn/patches/node-gyp-npm-13.1.0-tar8.patch` applies upstream nodejs/node-gyp#3396 (two lines, tar 8 has no Node streams) until a node-gyp release includes it; the Node headers it installs are identical to tar 7's. Also `websocket-driver` 0.7.5 → 0.8.3 (docs dev server, via SockJS), `ws` → 7.5.14 / 8.23.1, `minimatch` → 11.0.10, `glob` → 14.0.7, `node-forge` → 1.4.4, and `cross-spawn` 6.0.6 → 6.0.10 (NotesApp_windows). Dev-only: none of these are runtime dependencies of the published package
