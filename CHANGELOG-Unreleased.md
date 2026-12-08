### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

### Performance

- Observers of simple queries (`query.observe()` on queries that can be matched in memory) no longer slow down quadratically when one change set touches many records, for example a sync pull into a screen that shows a large list. Each change used to look up the record with `indexOf` and remove it with `splice`, a full scan of the current results per changed record; membership now uses a `Set`, and removals happen in one pass per change set. One observer processing 50k created records into an empty list: 426 ms → 10 ms on Node (`yarn benchmark:observer`). Result order and emissions are unchanged

### Changes

### Internal

- iOS test app (`native/iosTest`): moves to the UIScene life cycle. Apps built with the iOS 27 SDK (Xcode 27) fail at launch with "UIScene life cycle is required for apps built with this SDK", so `yarn test:ios` couldn't run there. The window and React Native now start in a new `SceneDelegate` (declared in `Info.plist` with `UIApplicationSceneManifest`), and `AppDelegate` only creates the React Native factory. Scenes are iOS 13+, so older Xcode and iOS versions keep working. Test app only, nothing in the published package changes
