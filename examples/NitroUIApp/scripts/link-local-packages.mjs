// Links this repo's NitromelonDB into node_modules, like the React Native example's `link:../..`:
//
//   node_modules/nitromelondb          -> ../../dist      (the library, built by `yarn build`)
//   node_modules/nitromelondb-nitro-ui -> ../../nitro-ui  (its NitroUI native module)
//
// Not `file:` dependencies: Bun copies those (dropping nitro-ui's links to native/) and installs
// their devDependencies, which pulls React Native into this app. An app outside this repo just
// depends on the published `nitromelondb` and `nitromelondb-nitro-ui` packages instead.
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(app, '../..')
const library = join(repo, 'dist')
const nativeModule = join(repo, 'nitro-ui')

if (!existsSync(join(library, 'package.json'))) {
  console.error(
    `NitromelonDB isn't built. Run \`yarn && yarn build\` in ${repo}, then \`bun install\` here again.`,
  )
  process.exit(1)
}

// The NitroUI CLI resolves nitro-core and Nitrogen from the module's own directory
if (!existsSync(join(nativeModule, 'node_modules', 'nitro-core'))) {
  const install = spawnSync('bun', ['install'], { cwd: nativeModule, stdio: 'inherit' })
  if (install.status !== 0) process.exit(install.status ?? 1)
}

function link(name, target) {
  const path = join(app, 'node_modules', name)
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path) || isLink(path)) rmSync(path, { recursive: true, force: true })
  symlinkSync(relative(dirname(path), target), path, 'dir')
}

function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

link('nitromelondb', library)
link('nitromelondb-nitro-ui', nativeModule)
