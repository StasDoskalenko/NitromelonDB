import { expect, test } from '@playwright/test'

test('uses wa-sqlite, persists writes, and reopens from a second tab', async ({ context, page }) => {
  const browserErrors: string[] = []
  page.on('pageerror', (error) => browserErrors.push(error.message))

  await page.goto('/')
  await expect(page.getByTestId('subtitle')).toContainText('wa-sqlite', { timeout: 90_000 })
  await expect(page.getByTestId('subtitle')).toContainText('100 notes')

  await page.getByTestId('title-input').fill('Web SQLite smoke')
  await page.getByTestId('body-input').fill('Persisted by IDBBatchAtomicVFS')
  await page.getByTestId('add-note-button').click()
  await expect(page.getByTestId('subtitle')).toContainText('101 notes')

  await page.reload()
  await expect(page.getByTestId('subtitle')).toContainText('wa-sqlite', { timeout: 90_000 })
  await expect(page.getByTestId('Web SQLite smoke')).toBeVisible()

  const secondTab = await context.newPage()
  secondTab.on('pageerror', (error) => browserErrors.push(error.message))
  await secondTab.goto('/')
  await expect(secondTab.getByTestId('subtitle')).toContainText('101 notes', { timeout: 90_000 })
  await expect(secondTab.getByTestId('Web SQLite smoke')).toBeVisible()

  await page.getByTestId('title-input').fill('Written by first tab')
  await page.getByTestId('body-input').fill('first concurrent writer')
  await secondTab.getByTestId('title-input').fill('Written by second tab')
  await secondTab.getByTestId('body-input').fill('second concurrent writer')
  await Promise.all([
    page.getByTestId('add-note-button').click(),
    secondTab.getByTestId('add-note-button').click(),
  ])
  await expect(page.getByTestId('subtitle')).toContainText(/10[23] notes/, { timeout: 90_000 })
  await expect(secondTab.getByTestId('subtitle')).toContainText(/10[23] notes/, {
    timeout: 90_000,
  })

  await page.reload()
  await expect(page.getByTestId('subtitle')).toContainText('103 notes', { timeout: 90_000 })
  await expect(page.getByTestId('Written by first tab')).toBeVisible()
  await expect(page.getByTestId('Written by second tab')).toBeVisible()

  expect(browserErrors).toEqual([])
})

test('survives a remote outage, works offline, reconnects, and persists through reload', async ({
  context,
  page,
}) => {
  const browserErrors: string[] = []
  page.on('pageerror', (error) => browserErrors.push(error.message))

  await page.goto('/')
  await expect(page.getByTestId('subtitle')).toContainText('wa-sqlite', { timeout: 90_000 })
  await expect(page.getByTestId('subtitle')).toContainText('100 notes')

  const remoteUrl = `${new URL(page.url()).origin}/metadata.json?remote-host-check=${Date.now()}`
  const remoteResponds = () =>
    page.evaluate(async (url) => {
      try {
        return (await fetch(url, { cache: 'no-store' })).ok
      } catch {
        return false
      }
    }, remoteUrl)
  expect(await remoteResponds()).toBe(true)

  await page.getByTestId('title-input').fill('Available before going offline')
  await page.getByTestId('body-input').fill('Stored in the local SQLite replica')
  await page.getByTestId('add-note-button').click()
  await expect(page.getByTestId('Available before going offline')).toBeVisible()

  // Model an authoritative backend that becomes unreachable independently of the loaded app.
  await page.route(remoteUrl, (route) => route.abort('connectionrefused'))
  expect(await remoteResponds()).toBe(false)

  await context.setOffline(true)
  try {
    const networkIsBlocked = await page.evaluate(async () => {
      try {
        await fetch(`/metadata.json?offline-check=${Date.now()}`, { cache: 'no-store' })
        return false
      } catch {
        return true
      }
    })
    expect(networkIsBlocked).toBe(true)

    // Reading and committing a new transaction must work without any network access.
    await expect(page.getByTestId('Available before going offline')).toBeVisible()
    await page.getByTestId('title-input').fill('Created while offline')
    await page.getByTestId('body-input').fill('Committed by wa-sqlite while networking was disabled')
    await page.getByTestId('add-note-button').click()
    await expect(page.getByTestId('subtitle')).toContainText('102 notes')
    await expect(page.getByTestId('Created while offline')).toBeVisible()
  } finally {
    // Reloading the uncached application shell is a hosting/PWA responsibility, so reconnect
    // before navigation and then verify that the offline transaction survived worker teardown.
    await context.setOffline(false)
    await page.unroute(remoteUrl)
  }

  // The same remote endpoint is usable again after connectivity is restored.
  expect(await remoteResponds()).toBe(true)
  await page.reload()
  await expect(page.getByTestId('subtitle')).toContainText('wa-sqlite', { timeout: 90_000 })
  await expect(page.getByTestId('subtitle')).toContainText('102 notes')
  await expect(page.getByTestId('Available before going offline')).toBeVisible()
  await expect(page.getByTestId('Created while offline')).toBeVisible()
  expect(browserErrors).toEqual([])
})

test('passes the shared adapter and SQLite-specific suites in Chromium', async ({ page }) => {
  test.setTimeout(600_000)
  await page.goto('/?adapter-tests=1')
  const status = page.getByTestId('adapter-tests-status')
  await expect(status).toContainText(/Done:|Failed:/, { timeout: 570_000 })
  const failures = await page.getByTestId('adapter-test-failure').allTextContents()
  expect(
    failures,
    failures.length ? `Adapter suite failures:\n\n${failures.join('\n\n')}` : undefined,
  ).toEqual([])
})

// Talks to the library's worker directly, to look at what it leaves in IndexedDB
test('vacuums the database stored in IndexedDB', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        Object.assign(window, { sqliteWorkerUrl: String(url) })
      }

      postMessage(message: { wasmUrl?: string }) {
        Object.assign(window, { sqliteWasmUrl: message.wasmUrl })
        super.postMessage(message)
      }
    }
  })
  await page.goto('/')
  await expect(page.getByTestId('subtitle')).toContainText('100 notes', { timeout: 90_000 })

  const result = await page.evaluate(async () => {
    const { sqliteWorkerUrl, sqliteWasmUrl } = window as unknown as Record<string, string>
    const dbName = 'vacuum-test'
    const schema = 'create table notes (id primary key, body text);'

    async function connect() {
      const worker = new Worker(sqliteWorkerUrl)
      let id = 0
      const call = (method: string, ...args: unknown[]) =>
        new Promise<any>((resolve, reject) => {
          id += 1
          const requestId = id
          const listener = ({ data }: MessageEvent) => {
            if (data.id !== requestId) return
            worker.removeEventListener('message', listener)
            if (data.error) reject(new Error(data.error.message))
            else resolve(data.value)
          }
          worker.addEventListener('message', listener)
          worker.postMessage({ id, tag: 1, method, args, wasmUrl: sqliteWasmUrl })
        })
      if ((await call('initialize', dbName, 1)).code !== 'ok') {
        await call('setUpWithSchema', dbName, schema, 1)
      }
      const value = async (sql: string) =>
        Object.values((await call('unsafeQueryRaw', sql, []))[0] as object)[0]
      const insert = (from: number, to: number, text: string) =>
        call(
          'unsafeExecuteMultiple',
          `with recursive n(i) as (select ${from} union all select i + 1 from n where i < ${to})
           insert into notes select 'n' || i, '${text}' || i || hex(zeroblob(1000)) from n;`,
        )
      return { worker, call, value, insert }
    }

    // How many IndexedDB entries the database has, how many contain `text`, and the files they are of
    async function stored(text: string) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(`nitromelondb-${dbName}`)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      let entries = 0
      let matches = 0
      const files = new Set<string>()
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<any[]>((resolve) => {
          const request = db.transaction(store).objectStore(store).getAll()
          request.onsuccess = () => resolve(request.result)
        })
        entries += rows.length
        rows.forEach(({ path, name }) => files.add(path ?? name))
        matches += rows.filter(
          ({ data }) => data && new TextDecoder('latin1').decode(data).includes(text),
        ).length
      }
      db.close()
      return { entries, matches, files: Array.from(files) }
    }

    const first = await connect()
    await first.insert(1, 10, 'kept')
    await first.insert(11, 2000, 'deleted-secret-text')
    await first.call('unsafeExecuteMultiple', "delete from notes where body like 'deleted%';")
    const before = { pages: await first.value('pragma page_count'), ...(await stored('secret')) }

    const start = performance.now()
    await first.call('vacuum')
    const ms = performance.now() - start
    const after = {
      pages: await first.value('pragma page_count'),
      free: await first.value('pragma freelist_count'),
      ...(await stored('secret')),
    }

    // The same connection writes past the old end of the file, then a new worker reads it
    await first.insert(3001, 5500, 'grown')
    await first.call('vacuum')
    const { files } = await stored('secret')
    first.worker.terminate()
    const second = await connect()
    const reopened = {
      integrity: await second.value('pragma integrity_check'),
      count: await second.value('select count(*) from notes'),
      version: await second.value('pragma user_version'),
    }

    // Another connection, as from another tab, that is reading
    const third = await connect()
    await third.call('unsafeExecuteMultiple', 'begin; select count(*) from notes;')
    let state = 'waiting'
    const vacuum = second.call('vacuum').then(
      () => {
        state = 'vacuumed'
      },
      (error) => {
        state = error.message
      },
    )
    // Longer than the adapter's busy_timeout
    await new Promise((resolve) => setTimeout(resolve, 7000))
    const whileReading = state
    await third.call('unsafeExecuteMultiple', 'commit;')
    await vacuum
    const afterReader = {
      state,
      integrity: await third.value('pragma integrity_check'),
      count: await third.value('select count(*) from notes'),
    }
    second.worker.terminate()
    third.worker.terminate()
    return { before, after, ms, files, reopened, whileReading, afterReader }
  })

  expect(result.before.matches).toBeGreaterThan(0)
  expect(result.after).toMatchObject({ free: 0, matches: 0 })
  expect(result.after.pages).toBeLessThan(Number(result.before.pages) / 5)
  expect(result.after.entries).toBeLessThan(result.before.entries / 5)
  // More than SQLite's page cache holds, so a temporary file would have been written out, and the VFS
  // doesn't delete all of it
  expect(result.files).toEqual(['/nitromelondb.db'])
  expect(result.reopened).toEqual({ integrity: 'ok', count: 2510, version: 1 })
  // Web Locks queue: the vacuum waits for the reader, instead of failing with a busy error
  expect(result.whileReading).toBe('waiting')
  expect(result.afterReader).toEqual({ state: 'vacuumed', integrity: 'ok', count: 2510 })
})
