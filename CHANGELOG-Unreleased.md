### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

- [Sync] Native Turbo Login (`unsafeTurbo`) now rejects a pulled record with a missing or non-string `id`, as the web adapter already did, with the same error: "expected sync record id to be a string". The whole load rolls back. Before, an id-less record at the start of a `created`/`updated` array was saved with a `NULL` id (a row `find()` can't reach) and the sync succeeded, and an id-less record after one with an id reused that id and failed with a misleading UNIQUE constraint error. Every record now also starts with cleared statement bindings, so nothing carries over from the previous record. If a record repeats the `id` key, the last one wins, as on web

### Performance

### Changes

### Internal

- iOS test app (`native/iosTest`): moves to the UIScene life cycle. Apps built with the iOS 27 SDK (Xcode 27) fail at launch with "UIScene life cycle is required for apps built with this SDK", so `yarn test:ios` couldn't run there. The window and React Native now start in a new `SceneDelegate` (declared in `Info.plist` with `UIApplicationSceneManifest`), and `AppDelegate` only creates the React Native factory. Scenes are iOS 13+, so older Xcode and iOS versions keep working. Test app only, nothing in the published package changes
