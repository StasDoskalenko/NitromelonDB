### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

### Performance

### Changes

### Internal

- CI: the `ci-check` job compiles `native/shared` and `native/nitro` as C++20 with `-Wall -Wextra -Werror` under both `g++` and `clang++` (`yarn check:native-syntax`), so GCC-only warnings such as the C++20 deprecation of `std::atomic_load(&shared_ptr)` (#290) fail in minutes on ubuntu instead of in the Windows job. It surfaced and fixed three warnings (a `-Wsign-compare` in `Database-sqlite.cpp`, a `-Wreorder` in the `Database` constructor, an unused `rt` in `runBlock`). `scripts/test-native-unit` now builds as C++20 too
