### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [SQLite] Native (iOS/Android/Windows Nitro): an SQLite error while setting up a new database or in `unsafeResetDatabase()` no longer crashes the app (`std::abort()`), which could happen on every launch while the cause lasted (a full disk on first launch, a lock held by another connection). The error now reaches JS, so `onSetUpError` runs, and has an `error.code`: `database_full`, `database_busy`, `database_io`, `database_corrupt`, or `database_error` for anything else. The message keeps the SQLite extended error code. A failed reset also switches SQLite's reset mode back off, so a later `VACUUM` on that connection can't wipe the database, and `database.unsafeResetDatabase()` puts the adapter back when the reset fails, instead of leaving the database unusable for the rest of the process. A native reset can fail after it has emptied the file, so after a failed reset the SQLite adapter fails other calls with that error until `unsafeResetDatabase()` is called again and succeeds. Native, so rebuild the app (#61)
- [SQLite] Native (Nitro): when React Native tears a runtime down and NitromelonDB closes its databases (Android's `NitromelonHost` module on `invalidate()`), the native database object now refuses every later call with a `connection was closed (the React Native runtime was torn down)` error. Before, it closed the SQLite handle but kept using it, a use-after-free. The native code also checks for a closed handle wherever it uses one (including `initialize`, `unsafeExecute` with `sqlString` and the schema check), and setting up or resetting a closed database fails with that same error, not a `database_*` code. Native-only, so rebuild the app

### Performance

### Changes

### Internal

- Removed `native/shared/DatabaseBridge.cpp`, the old-bridge JSI installer. Its body only compiled on Windows, and the Windows project doesn't build it (Windows installs through Nitro), so nothing used it
- iOS test app (`native/iosTest`): moves to the UIScene life cycle. Apps built with the iOS 27 SDK (Xcode 27) fail at launch with "UIScene life cycle is required for apps built with this SDK", so `yarn test:ios` couldn't run there. The window and React Native now start in a new `SceneDelegate` (declared in `Info.plist` with `UIApplicationSceneManifest`), and `AppDelegate` only creates the React Native factory. Scenes are iOS 13+, so older Xcode and iOS versions keep working. Test app only, nothing in the published package changes
