### Highlights

### BREAKING CHANGES

### Deprecations

### New features

### Fixes

### Performance

### Changes

### Internal

- Build: the library's Babel config uses `@babel/plugin-transform-*` in place of seven deprecated `@babel/plugin-proposal-*` plugins (class-properties, json-strings, nullish-coalescing-operator, object-rest-spread, optional-chaining, private-methods, unicode-property-regex), with the same options. Babel's newer transforms emit slightly tighter optional chaining in `dist/` (fewer temporaries, `a == null || a.f()` for calls whose value is unused), same behavior. The root lockfile moves Metro from 0.87.0 to 0.87.3, which no longer depends on `image-size` (CVE-2025-71329 / GHSA-5p2g-fcmc-qvqq). Dev-only: none of these are runtime dependencies of the published package
