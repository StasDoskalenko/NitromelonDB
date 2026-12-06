import { NativeModules, Platform } from 'react-native'
import SQLiteAdapter from './index'
import { taskQuery, testSchema } from '../__tests__/helpers'
import commonTests from '../__tests__/commonTests'
import sqliteTests from '../__tests__/sqliteTests'
import { invariant } from '../../utils/common'
import DatabaseAdapterCompat from '../compat'
import { toPromise } from '../../utils/fp/Result'

const SQLiteAdapterTest = (spec) => {
  const isWeb = Platform.OS === 'web'
  const configurations = [
    isWeb
      ? { name: 'SQLiteAdapter (wa-sqlite)', options: {}, expectedDispatcherType: 'wa-sqlite' }
      : { name: 'SQLiteAdapter (Nitro)', options: {}, expectedDispatcherType: 'nitro' },
  ]

  configurations.forEach(({ name: configurationName, options, expectedDispatcherType }) => {
    spec.describe(configurationName, () => {
      spec.it('configures adapter correctly', async () => {
        const adapter = new SQLiteAdapter({ schema: testSchema, ...options })
        expect(adapter._dispatcherType).toBe(expectedDispatcherType)
        if (isWeb) {
          await adapter.initializingPromise
        }
      })

      // These builds have no encryption (the default), so a passphrase must fail loudly, before
      // anything is written. The encryption build is tested by `yarn test:native-unit` and by the
      // NotesApp encryption upgrade job (scripts/ci-notesapp-encryption-upgrade.sh).
      spec.it('fails loudly when given a passphrase without the encryption build', async () => {
        expect(SQLiteAdapter.isEncryptionAvailable()).toBe(false)
        let error = null
        try {
          // eslint-disable-next-line no-new
          new SQLiteAdapter({ schema: testSchema, ...options, encryption: { passphrase: 'k' } })
        } catch (e) {
          error = e
        }
        expect(error && error.code).toBe('encryption_unavailable')
        if (!isWeb) {
          // Reads the file header natively; never creates the file
          const dbName = `never-created-${Math.random().toString(36).slice(2)}`
          expect(await SQLiteAdapter.getDatabaseEncryptionState(dbName)).toBe('missing')
        }
      })

      // Adapter option validation is deliberately disabled in production builds. The web
      // integration suite runs against the production Expo export, so keep that assertion in
      // Jest/development while exercising the runtime contract here.
      const testCases = commonTests().filter(
        ([testName]) =>
          !(
            isWeb &&
            process.env.NODE_ENV === 'production' &&
            testName === 'validates adapter options'
          ),
      )
      const onlyTestCases = testCases.filter(([, , isOnly]) => isOnly)
      const testCasesToRun = onlyTestCases.length ? onlyTestCases : testCases

      testCasesToRun.forEach((testCase) => {
        const [name, test] = testCase
        spec.it(name, async () => {
          const dbName = `file:testdb${Math.random()}?mode=memory&cache=shared`
          const adapter = new SQLiteAdapter({ schema: testSchema, dbName, ...options })
          invariant(
            adapter._dispatcherType === expectedDispatcherType,
            `Expected adapter to be ${expectedDispatcherType}`,
          )
          if (isWeb) {
            await adapter.initializingPromise
          }
          await test(
            new DatabaseAdapterCompat(adapter),
            SQLiteAdapter,
            { dbName, ...options },
            Platform.OS,
          )
        })
      })

      // sqlite-specific tests (file-backed only, skip on LokiJS)
      sqliteTests().forEach((testCase) => {
        const [name, test] = testCase
        spec.it(name, async () => {
          const dbName = `file:testdb${Math.random()}?mode=memory&cache=shared`
          const adapter = new SQLiteAdapter({ schema: testSchema, dbName, ...options })
          invariant(
            adapter._dispatcherType === expectedDispatcherType,
            `Expected adapter to be ${expectedDispatcherType}`,
          )
          if (isWeb) {
            await adapter.initializingPromise
          }
          await test(
            new DatabaseAdapterCompat(adapter),
            SQLiteAdapter,
            { dbName, ...options },
            Platform.OS,
          )
        })
      })

      // A runtime teardown (platform::onDestroy) closes the file under the adapter's feet. Every
      // later call must fail with an error, not reach the closed SQLite handle. Android's test app
      // can fire the teardown listeners (native/androidTest BridgeTestReporter).
      const simulateRuntimeDestroy = NativeModules.BridgeTestReporter?.simulateRuntimeDestroy
      if (!isWeb && simulateRuntimeDestroy) {
        spec.it('refuses calls after a runtime teardown closed the database', async () => {
          const dbName = `runtime-teardown-${Math.random().toString(36).slice(2)}`
          const underlying = new SQLiteAdapter({ schema: testSchema, dbName, ...options })
          const adapter = new DatabaseAdapterCompat(underlying)
          await adapter.batch([['create', 'tasks', { id: 't1', text1: 'before teardown' }]])
          await adapter.setLocal('key', 'value')
          expect(await adapter.count(taskQuery())).toBe(1)

          // Closes every database registered for teardown, this one included
          simulateRuntimeDestroy()

          const expectClosed = async (name, call) => {
            let error = null
            try {
              await call()
            } catch (e) {
              error = e
            }
            invariant(error, `${name} after a runtime teardown should fail`)
            expect(String(error.message).includes('the React Native runtime was torn down')).toBe(
              true,
            )
          }
          await expectClosed('count', () => adapter.count(taskQuery()))
          await expectClosed('find', () => adapter.find('tasks', 't1'))
          await expectClosed('query', () => adapter.query(taskQuery()))
          await expectClosed('getLocal', () => adapter.getLocal('key'))
          await expectClosed('batch', () =>
            adapter.batch([['create', 'tasks', { id: 't2', text1: 'after teardown' }]]),
          )
          await expectClosed('unsafeExecute', () =>
            adapter.unsafeExecute({ sqlString: 'select 1' }),
          )
          await expectClosed('unsafeResetDatabase', () => adapter.unsafeResetDatabase())

          // Closing it as well is fine, and a new adapter opens the file again with its data
          await toPromise((callback) => underlying.unsafeCloseConnection(callback))
          const reopened = new SQLiteAdapter({ schema: testSchema, dbName, ...options })
          try {
            const reopenedAdapter = new DatabaseAdapterCompat(reopened)
            expect(await reopenedAdapter.count(taskQuery())).toBe(1)
            expect(await reopenedAdapter.getLocal('key')).toBe('value')
          } finally {
            await toPromise((callback) => reopened.unsafeCloseConnection(callback))
          }
        })
      }

      if (onlyTestCases.length) {
        spec.it('BROKEN SETUP', async () => {
          throw new Error('Do not commit tests with it.only')
        })
      }
    })
  })
}

export default SQLiteAdapterTest
