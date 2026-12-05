// Usage: node .funnygames/verify.mjs /path/to/funny-games-infra
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { cp, copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { finalizeRelease } from './build.mjs'
const { observeAssetRequests } = await import(
  pathToFileURL(
    path.join(path.resolve(process.argv[2]), 'tools/asset-idle.mjs'),
  )
)
const infra = path.resolve(process.argv[2])
const root = path.resolve(import.meta.dirname, '..')
const { observeSandsMedia } = await import(
  pathToFileURL(path.join(infra, 'tools/sands-media.mjs'))
)
const { respondToObject } = await import(
  pathToFileURL(path.join(infra, 'tools/object-response.mjs'))
)
const { chromium } = await import(
  pathToFileURL(path.join(infra, 'node_modules/playwright/index.mjs'))
)
const { checkShiftingSands } = await import(
  pathToFileURL(
    process.env.GAME_VERIFY_CHECK_MODULE ||
      path.join(infra, 'tools/game-checks-sands.mjs'),
  )
)
const { waitForSandsState } = await import(
  pathToFileURL(path.join(infra, 'tools/game-checks-sands.mjs'))
)
const { chromiumLaunchOptions, portalDocument } = await import(
  pathToFileURL(path.join(infra, 'tools/game-checks.mjs'))
)
const output = path.join(root, 'dist')
const index = await readFile(path.join(output, 'index.html'), 'utf8')
const firstPrefix = index.match(
  /\/releases\/[a-f0-9]{40}-[1-9][0-9]*-[1-9][0-9]*\//,
)?.[0]
assert.ok(firstPrefix, 'Build the immutable release first')
const secondPrefix = `/releases/${'b'.repeat(40)}-400002-1/`
const secondRoot = await mkdtemp(
  path.join(os.tmpdir(), 'sands-second-release-'),
)
const firstOutput = path.join(secondRoot, 'first')
await cp(output, firstOutput, { recursive: true })
// Compile the second real Vite artifact with its own base. The completed, checked
// original Almanac bake is shared; no synthetic runtime state or rewritten JS.
const build = spawnSync(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'build',
    '--base',
    secondPrefix,
    '--outDir',
    path.join(secondRoot, 'dist'),
    '--emptyOutDir',
  ],
  { cwd: root, env: { ...process.env, ITCH: '1' }, stdio: 'inherit' },
)
if (build.error || build.status !== 0)
  throw build.error ?? new Error('Second release compilation failed')
await copyFile(path.join(root, 'LICENSE'), path.join(secondRoot, 'LICENSE'))
await finalizeRelease(secondRoot, { basePath: secondPrefix })
const roots = new Map([
  [firstPrefix, firstOutput],
  [secondPrefix, path.join(secondRoot, 'dist')],
])
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.m4a': 'audio/mp4',
  '.sf3': 'application/octet-stream',
  '.mid': 'audio/midi',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain',
}
let origin,
  active = firstPrefix
const failures = []
const mediaTrace = !!process.env.GAME_VERIFY_MEDIA_TRACE
const stamp = () => Math.round(performance.now())
const mediaLog = (event, data) => {
  if (mediaTrace) console.log('MEDIA', stamp(), event, JSON.stringify(data))
}
const cpuRate = Number(process.env.GAME_VERIFY_CPU_RATE ?? 1)
const burnMs = Number(process.env.GAME_VERIFY_BURN_MS ?? 0)
assert.ok(
  Number.isFinite(cpuRate) && cpuRate >= 1 && cpuRate <= 8,
  'CPU rate must be 1..8',
)
assert.ok(
  Number.isFinite(burnMs) && burnMs >= 0 && burnMs <= 40,
  'Burn must be 0..40 ms',
)
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/portal') {
    res.setHeader('content-type', 'text/html')
    res.end(
      portalDocument(
        'shifting-sands',
        origin + firstPrefix + 'index.html' + (burnMs ? `?burn=${burnMs}` : ''),
      ),
    )
    return
  }
  const base = [...roots.keys()].find((prefix) =>
    url.pathname.startsWith(prefix),
  )
  const directory = roots.get(base)
  const file =
    directory &&
    path.resolve(directory, decodeURIComponent(url.pathname.slice(base.length)))
  if (!file || !file.startsWith(directory + path.sep)) {
    failures.push('Outside release: ' + req.url)
    res.writeHead(404).end()
    return
  }
  try {
    res.setHeader(
      'content-type',
      types[path.extname(file)] || 'application/octet-stream',
    )
    respondToObject(req, res, {
      bytes: await readFile(file),
      contentType: types[path.extname(file)] || 'application/octet-stream',
      cacheControl: 'public, max-age=31536000, immutable',
    })
  } catch {
    failures.push('Missing: ' + req.url)
    res.writeHead(404).end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
origin = `http://127.0.0.1:${server.address().port}`
let browser, trace
try {
  browser = await chromium.launch(chromiumLaunchOptions())
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  })
  context.setDefaultTimeout(180000)
  if (mediaTrace)
    await context.addInitScript(() => {
      let next = 0
      window.Audio = new Proxy(window.Audio, {
        construct(Target, args) {
          const el = Reflect.construct(Target, args),
            id = ++next
          for (const event of [
            'loadstart',
            'abort',
            'emptied',
            'loadedmetadata',
            'seeking',
            'seeked',
            'suspend',
            'play',
            'pause',
            'error',
          ])
            el.addEventListener(event, () =>
              console.log(
                'AUDIO_LIFECYCLE',
                JSON.stringify({
                  id,
                  event,
                  src: el.currentSrc || el.src,
                  time: el.currentTime,
                  duration: el.duration,
                  network: el.networkState,
                  ready: el.readyState,
                  error: el.error?.message,
                }),
              ),
            )
          return el
        },
      })
    })
  const media = await observeSandsMedia(
    context,
    origin + firstPrefix + 'index.html',
  )
  const page = await context.newPage()
  if (mediaTrace)
    page.on('console', (message) => {
      if (message.text().startsWith('AUDIO_LIFECYCLE'))
        mediaLog('element', message.text())
    })
  const waitForAssets = observeAssetRequests(page, {
    ignoreRequest: media.observes,
  })
  if (mediaTrace) {
    let next = 0
    const ids = new Map()
    for (const event of [
      'request',
      'requestfinished',
      'requestfailed',
      'response',
    ])
      page.on(event, (item) => {
        const request = event === 'response' ? item.request() : item
        if (!request.url().includes('/assets/music/')) return
        if (!ids.has(request)) ids.set(request, ++next)
        mediaLog(event, {
          id: ids.get(request),
          url: request.url(),
          range: request.headers().range,
          failure: request.failure(),
          status: event === 'response' ? item.status() : undefined,
        })
      })
    page.on('framenavigated', (frame) => mediaLog('navigation', frame.url()))
    const cdp = await context.newCDPSession(page)
    await cdp.send('Media.enable')
    for (const event of [
      'playerCreated',
      'playerPropertiesChanged',
      'playerEventsAdded',
      'playerErrorsRaised',
    ])
      cdp.on('Media.' + event, (data) => mediaLog(event, data))
  }
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text())
  })
  page.on('requestfailed', (request) => {
    if (!media.handles(request))
      failures.push(request.url() + ': ' + request.failure()?.errorText)
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const request = route.request()
    const documentBase = [...roots.keys()].find((base) =>
      request
        .frame()
        .url()
        .startsWith(origin + base),
    )
    const allowed =
      url.pathname === '/portal' ||
      (request.isNavigationRequest() &&
        url.pathname === active + 'index.html') ||
      (documentBase && url.pathname.startsWith(documentBase))
    if (url.origin !== origin || !allowed) {
      failures.push('Unexpected runtime request: ' + url.href)
      return route.abort()
    }
    return route.continue()
  })
  await page.goto(origin + '/portal')
  const frame = page.frameLocator('iframe')
  const child = async () => {
    await frame.locator('body').waitFor()
    return page
      .frames()
      .find((candidate) => candidate.url().startsWith(origin + active))
  }
  if (cpuRate > 1) {
    const game = await child()
    await waitForSandsState(game, () => window.__spike?.title().up)
    const cdp = await context.newCDPSession(game).catch((error) => {
      if (!error.message.includes('part of the parent frame')) throw error
      return context.newCDPSession(page)
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate })
  }
  if (process.env.GAME_VERIFY_TRACE) {
    trace = setInterval(async () => {
      try {
        const game = await child()
        console.log(
          'STATE',
          JSON.stringify(
            await game.evaluate(() => {
              const s = window.__spike
              return s
                ? {
                    title: s.title().up,
                    opening: s.openingPhase()?.phase,
                    talk: s.talk(),
                    dock: s.dock().phase,
                    visit: s.visit().focus,
                    menu: s.menuState(),
                    sim: s.sim(),
                  }
                : null
            }),
          ),
        )
      } catch {}
    }, 10000)
    trace.unref()
  }
  await checkShiftingSands({
    page,
    frame,
    child,
    context,
    waitForAssets,
    trace: process.env.GAME_VERIFY_TRACE
      ? (event) => console.log('INPUT', JSON.stringify(event))
      : undefined,
  })
  const game = await child()
  // Pausing with a real key saves the run at a stable position before navigation.
  await page.keyboard.press('p', { delay: 300 })
  await waitForSandsState(
    game,
    () =>
      JSON.parse(sessionStorage.getItem('shifting-sands:ui:v1') || 'null')
        ?.s === 'pause',
  )
  const saved = await game.evaluate(() => ({
    settings: localStorage.getItem('shift.settings.v1'),
    run: JSON.parse(localStorage.getItem('shifting-sands:run:v1:seed1')),
  }))
  await waitForAssets({ timeoutMs: 30000 })
  media.addRelease(origin + secondPrefix + 'index.html')
  active = secondPrefix
  await game.goto(origin + secondPrefix + 'index.html?title=&quality=low')
  await waitForSandsState(game, () => window.__spike?.title().up)
  assert.equal(
    await game.evaluate(() => window.__spike.title().returning),
    true,
  )
  assert.equal(
    await game.evaluate(() => localStorage.getItem('shift.settings.v1')),
    saved.settings,
  )
  const restored = await game.evaluate(() => window.__spike.sim())
  assert.ok(
    Math.hypot(restored.x - saved.run.x, restored.z - saved.run.z) < 2,
    'Second immutable release lost the saved ship position',
  )
  await waitForAssets({ timeoutMs: 30000 })
  await media.verify()
  assert.deepEqual(failures, [])
  console.log(
    'PASS real New game/conversation/undock/ship steering, settings and run reload, two independently built release prefixes, no external/missing requests',
  )
  await context.close()
} finally {
  clearInterval(trace)
  await browser?.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await rm(secondRoot, { recursive: true, force: true })
}
