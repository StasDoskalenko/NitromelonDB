// NitroUI bundler plugin for NitromelonDB. List it in the app's app.json:
//
//   "bundler": { "plugins": ["nitromelondb-nitro-ui/bundler"] }
//
// NitroUI bundles with Rolldown, which knows nothing of React Native's platform files. NitromelonDB
// keeps its native code paths in `*.native.js` files (the SQLite dispatcher, native random ids, ...)
// and reaches its HybridObject through one module, `nitro/index`. For files inside `nitromelondb`,
// this plugin:
//
// 1. Prefers `x.native.js` (or `.ts`) over `x.js`, as Metro does on iOS and Android.
// 2. Replaces `nitro/index` (which imports react-native-nitro-modules) with this package's
//    `src/nitromelon.ts`, which creates the same `nitromelon` object from the Nitro v1 module.
// 3. Resolves `react` from the app, so the library's hooks and the app share one copy of React.
//
// And for the app's own imports of `nitromelondb` and `nitromelondb/*`:
//
// 4. Goes through a small ESM facade, so default imports work. The library ships CommonJS (Babel
//    output, `exports.default` + `__esModule`). NitroUI apps are `"type": "module"`, and there
//    Rolldown follows Node: a default import is the whole `module.exports`, so
//    `import SQLiteAdapter from 'nitromelondb/adapters/sqlite'` would get an object, not the class.
//    The facade is not a Node ESM module, so Rolldown honors `__esModule`, as Metro and Babel do.
//
// The library's JavaScript itself is unchanged: the same build runs on React Native and NitroUI.
import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDirectory = dirname(fileURLToPath(import.meta.url))
const nitromelonEntry = join(packageDirectory, 'src', 'nitromelon.ts')
const platformSuffixes = ['.native.ts', '.native.tsx', '.native.js']
const plainSuffixes = ['.ts', '.tsx', '.js', '.cjs', '.mjs', '.json']
const nitroModuleSuffix = `${sep}nitro${sep}index`
const facadePrefix = '\0nitromelondb-facade:'

function findLibraryDirectory(root) {
  const require = createRequire(join(root, 'package.json'))
  let manifest
  try {
    manifest = require.resolve('nitromelondb/package.json')
  } catch {
    throw new Error(
      "nitromelondb-nitro-ui/bundler: cannot find nitromelondb. Add it to the app's dependencies and install again.",
    )
  }
  return realpathSync(dirname(manifest))
}

function withoutExtension(path) {
  return path.replace(/\.(native\.)?(c|m)?(j|t)sx?$/, '')
}

// Metro's order: `x.native.*`, then `x.*`, and only then the directory `x/index.native.*`. Returns
// null wherever Rolldown's own resolution already gives the right file.
function platformFile(base) {
  const firstExisting = (paths) => paths.find((path) => existsSync(path)) ?? null
  const file = firstExisting(platformSuffixes.map((suffix) => base + suffix))
  if (file !== null) return file
  if (firstExisting(plainSuffixes.map((suffix) => base + suffix)) !== null) return null
  return firstExisting(platformSuffixes.map((suffix) => join(base, `index${suffix}`)))
}

/** @param {{ root: string }} context */
export default function nitromelondb(context) {
  const libraryDirectory = findLibraryDirectory(context.root)
  const appManifest = join(context.root, 'package.json')
  const isLibraryFile = (path) =>
    path.startsWith(libraryDirectory + sep) && !path.includes(`${sep}node_modules${sep}`)

  return {
    name: 'nitromelondb',
    async resolveId(source, importer, options) {
      if (importer === undefined || importer.startsWith(facadePrefix)) return null
      let importerPath
      try {
        importerPath = realpathSync(importer)
      } catch {
        return null
      }
      if (!isLibraryFile(importerPath)) {
        if (source !== 'nitromelondb' && !source.startsWith('nitromelondb/')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        return resolved === null ? null : facadePrefix + resolved.id
      }

      if (source === 'react' || source.startsWith('react/')) {
        const resolved = await this.resolve(source, appManifest, { ...options, skipSelf: true })
        return resolved ?? null
      }

      if (!source.startsWith('.')) return null
      const base = withoutExtension(resolve(dirname(importerPath), source))
      if (base.endsWith(nitroModuleSuffix)) return nitromelonEntry
      return platformFile(base)
    },
    load(id) {
      if (!id.startsWith(facadePrefix)) return null
      const target = JSON.stringify(id.slice(facadePrefix.length))
      return `export * from ${target}\nexport { default } from ${target}\n`
    },
  }
}
