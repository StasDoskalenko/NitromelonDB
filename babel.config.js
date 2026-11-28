const plugins = [
  [
    '@babel/plugin-transform-runtime',
    {
      helpers: true,
      // regenerator: true,
    },
  ],
  [
    '@babel/plugin-transform-modules-commonjs',
    {
      loose: true, // improves speed & code size; unlikely to be a problem
      strict: false,
      strictMode: true,
      allowTopLevelThis: true,
      // this would improve speed&code size but breaks 3rd party code. can we apply it to our paths only?
      // (same with struct: true)
      // noInterop: true,
    },
  ],
  ['@babel/plugin-proposal-decorators', { legacy: true }],
  ['@babel/plugin-transform-class-properties', { loose: true }],
  [
    '@babel/plugin-transform-classes',
    {
      loose: true, // spits out cleaner and faster output
    },
  ],
  '@babel/plugin-syntax-dynamic-import',
  '@babel/plugin-transform-block-scoping',
  '@babel/plugin-transform-json-strings',
  '@babel/plugin-transform-unicode-property-regex',
  // See http://incaseofstairs.com/six-speed/ for speed comparison between native and transpiled ES6
  '@babel/plugin-transform-optional-chaining',
  ['@babel/plugin-transform-private-methods', { loose: true }],
  '@babel/plugin-transform-template-literals',
  '@babel/plugin-transform-literals',
  '@babel/plugin-transform-function-name',
  '@babel/plugin-transform-arrow-functions',
  '@babel/plugin-transform-nullish-coalescing-operator',
  '@babel/plugin-transform-shorthand-properties',
  '@babel/plugin-transform-spread',
  [
    '@babel/plugin-transform-object-rest-spread',
    {
      // use fast Object.assign
      loose: true,
    },
  ],
  '@babel/plugin-transform-react-jsx',
  [
    '@babel/plugin-transform-computed-properties',
    {
      // 2-3x faster, unlikely to be an issue
      loose: true,
    },
  ],
  '@babel/plugin-transform-sticky-regex',
  '@babel/plugin-transform-unicode-regex',
  // TODO: fast-async is faster and cleaner, but causes a weird issue on older Android RN targets without jsc-android
  // '@babel/plugin-transform-async-to-generator',
  [
    // TODO: We can get this faster by tweaking with options, but have to test thoroughly...
    'module:fast-async',
    {
      spec: true,
    },
  ],
]

const minifyPlugins = [
  'minify-flip-comparisons',
  'minify-guarded-expressions',
  'minify-dead-code-elimination',
]

const typescriptPlugin = (isTSX) => [
  '@babel/plugin-transform-typescript',
  { allowDeclareFields: true, isTSX },
]

const envPlugins = (head = []) => ({
  development: {
    plugins: [...head, ...plugins],
  },
  production: {
    plugins: [...head, ...plugins, ...minifyPlugins],
  },
  test: {
    plugins: [...head, ...plugins, '@babel/plugin-syntax-jsx'],
  },
})

const testPlugins = [...plugins, '@babel/plugin-syntax-jsx']
const webWorkerPlugins = plugins.filter(
  (plugin) => !(Array.isArray(plugin) && plugin[0] === 'module:fast-async'),
)
const webWorkerTestPlugins = [...webWorkerPlugins, '@babel/plugin-syntax-jsx']
// Match normalized, linked and absolute paths. Metro may resolve this repository
// through a `link:` dependency, so relying on the source path starting at
// `sqlite-wasm` can accidentally send worker async iterators through nodent.
const webWorkerSource =
  /(?:^|[\\/])(?:adapters[\\/]sqlite[\\/]sqlite-wasm[\\/].*|wa-sqlite\.worker)\.ts$/

// Tests for the standard (2023-11) decorators, compiled the way an app opting into them would be.
// Node runs class fields, private members and static blocks natively, so only the decorators and
// the module transform are needed; the legacy list above would compile classes down and clash.
const standardDecoratorsTest = /\.standard\.test\.js$/
const standardDecoratorsTestPlugins = [
  ['@babel/plugin-proposal-decorators', { version: '2023-11' }],
  [
    '@babel/plugin-transform-modules-commonjs',
    { loose: true, strict: false, strictMode: true, allowTopLevelThis: true },
  ],
  '@babel/plugin-syntax-jsx',
]

// TypeScript must run before class-properties / decorators. Babel concatenates
// override plugins after parent plugins, so TS files get a full plugin list here
// instead of a parent config plus a trailing transform-typescript override.
// Export a function so Metro can attach `testPlugins` without Babel treating it
// as an unknown config option.
function babelConfig(api) {
  api.cache(true)
  return {
    overrides: [
      {
        test: standardDecoratorsTest,
        plugins: standardDecoratorsTestPlugins,
      },
      {
        test: webWorkerSource,
        env: {
          development: { plugins: [typescriptPlugin(false), ...webWorkerPlugins] },
          production: {
            plugins: [typescriptPlugin(false), ...webWorkerPlugins, ...minifyPlugins],
          },
          test: { plugins: [typescriptPlugin(false), ...webWorkerTestPlugins] },
        },
      },
      {
        test: /\.tsx$/,
        exclude: /[\\/]adapters[\\/]sqlite[\\/]sqlite-wasm[\\/]/,
        env: envPlugins([typescriptPlugin(true)]),
      },
      {
        test: /\.ts$/,
        exclude: webWorkerSource,
        env: envPlugins([typescriptPlugin(false)]),
      },
      {
        exclude: [/\.tsx?$/, standardDecoratorsTest],
        env: envPlugins(),
      },
    ],
  }
}

babelConfig.testPlugins = testPlugins
babelConfig.testPluginsForFile = (filename) =>
  webWorkerSource.test(filename) ? webWorkerTestPlugins : testPlugins

module.exports = babelConfig
