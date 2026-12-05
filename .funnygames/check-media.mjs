// Exercise Chromium's real Ogg metadata/seek requests against R2-like HTTP.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const infra = path.resolve(process.argv[2])
const { chromium } = await import(
  pathToFileURL(path.join(infra, 'node_modules/playwright/index.mjs'))
)
const { observeSandsMedia } = await import(
  pathToFileURL(path.join(infra, 'tools/sands-media.mjs'))
)
const { respondToObject } = await import(
  pathToFileURL(path.join(infra, 'tools/object-response.mjs'))
)
const bytes = await readFile(
  new URL('../public/assets/music/reverie.harp.ogg', import.meta.url),
)
const playlistName = 'beethoven-sonata17-adagio.harp.ogg'
const playlistBytes = await readFile(
  new URL('../public/assets/music/' + playlistName, import.meta.url),
)
const prefix = `/releases/${'a'.repeat(40)}-1-1/`
const html =
  Buffer.from(`<link rel="icon" href="data:,"><button id="play">Play</button><script>
window.song=new Audio(new URL('assets/music/reverie.harp.ogg',location.href));song.preload='metadata';
document.querySelector('button').onclick=()=>{song.play().catch(()=>{});};
</script>`)
const timers = new Set()
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === prefix + 'index.html')
    return respondToObject(req, res, {
      bytes: html,
      contentType: 'text/html',
      cacheControl: 'no-store',
    })
  const name = url.pathname.slice((prefix + 'assets/music/').length)
  if (
    !url.pathname.startsWith(prefix + 'assets/music/') ||
    ![
      'reverie.harp.ogg',
      playlistName,
      'missing.ogg',
      'broken.ogg',
      'corrupt.ogg',
    ].includes(name)
  )
    return respondToObject(req, res)
  if (name === 'missing.ogg') return respondToObject(req, res)
  if (name === 'corrupt.ogg')
    return respondToObject(req, res, {
      bytes: Buffer.from('not an Ogg stream'),
      contentType: 'audio/ogg',
      cacheControl: 'no-store',
    })
  const output = {
    writeHead: (...args) => res.writeHead(...args),
    end: (body) => {
      if (!body?.length || req.method === 'HEAD') return res.end(body)
      if (name === 'broken.ogg') {
        res.flushHeaders()
        res.write(body.subarray(0, 64))
        const timer = setTimeout(() => {
          timers.delete(timer)
          res.destroy()
        }, 100)
        timers.add(timer)
        return
      }
      let offset = 0
      const send = () => {
        if (res.destroyed) return
        if (offset >= body.length) return res.end()
        res.write(body.subarray(offset, offset + 65536))
        offset += 65536
        const timer = setTimeout(() => {
          timers.delete(timer)
          send()
        }, 20)
        timers.add(timer)
      }
      send()
    },
  }
  respondToObject(req, output, {
    bytes: name === playlistName ? playlistBytes : bytes,
    contentType: 'audio/ogg',
    cacheControl: 'public, max-age=31536000, immutable',
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const entrypoint = `http://127.0.0.1:${server.address().port}${prefix}index.html`
const browser = await chromium.launch()
try {
  for (const scenario of [
    'seek',
    'playlist',
    'inert',
    'missing',
    'broken',
    'corrupt',
    'nonmedia',
  ]) {
    const context = await browser.newContext()
    const media = await observeSandsMedia(context, entrypoint)
    const unexpected = [],
      cancelled = [],
      statuses = []
    context.on('requestfailed', (req) => {
      cancelled.push({
        url: req.url(),
        type: req.resourceType(),
        error: req.failure()?.errorText,
      })
      if (process.env.SANDS_MEDIA_STRICT_BASELINE || !media.handles(req))
        unexpected.push(req.url())
    })
    context.on('response', (res) => {
      if (res.status() >= 400) statuses.push(res.status())
    })
    if (process.env.SANDS_MEDIA_TRACE) {
      context.on('response', (res) =>
        console.log(
          'RESPONSE',
          res.url(),
          res.status(),
          res.request().headers().range,
        ),
      )
      context.on('requestfailed', (req) =>
        console.log('FAILED', req.url(), req.headers().range, req.failure()),
      )
    }
    const page = await context.newPage()
    await page.route('**/*', (route) => route.continue())
    await page.goto(entrypoint)
    const brokenFailure =
      scenario === 'broken'
        ? page.waitForEvent('requestfailed', {
            predicate: (req) => req.url().endsWith('/broken.ogg'),
            timeout: 10000,
          })
        : undefined
    if (['missing', 'broken', 'corrupt'].includes(scenario))
      await page.evaluate((kind) => {
        song.src = song.src.replace('reverie.harp.ogg', kind + '.ogg')
      }, scenario)
    if (['seek', 'playlist', 'nonmedia'].includes(scenario))
      await page.waitForFunction(
        () => song.readyState >= 1 && Number.isFinite(song.duration),
      )
    if (scenario !== 'inert') await page.click('#play')
    if (['seek', 'playlist', 'nonmedia'].includes(scenario)) {
      await page.waitForFunction(
        () => song.readyState >= 1 && Number.isFinite(song.duration),
      )
      await page.evaluate(() => {
        song.currentTime = 100
      })
      await page.waitForFunction(
        () => song.currentTime > 100.2 && !song.paused && song.readyState >= 2,
      )
      await page.waitForTimeout(300)
      if (scenario === 'playlist') {
        await page.evaluate((name) => {
          song.src = new URL('assets/music/' + name, location.href).href
          song.play().catch(() => {})
        }, playlistName)
        await page.waitForFunction(
          (name) =>
            song.currentSrc.endsWith('/' + name) &&
            song.readyState >= 2 &&
            song.currentTime > 0.2 &&
            !song.paused,
          playlistName,
        )
        await page.waitForTimeout(300)
      }
      if (scenario === 'nonmedia') {
        await page.route('**/reverie.harp.ogg', (route) =>
          route.request().resourceType() === 'fetch'
            ? route.abort('aborted')
            : route.continue(),
        )
        await page.evaluate(() =>
          fetch('assets/music/reverie.harp.ogg').catch(() => {}),
        )
        assert.ok(
          cancelled.some(
            (req) => req.type === 'fetch' && req.error === 'net::ERR_ABORTED',
          ),
          'fetch cancellation was not exercised',
        )
        assert.ok(
          unexpected.length,
          'non-media cancellations must remain failures',
        )
      } else {
        await media.verify()
        assert.ok(
          cancelled.some(
            (x) => x.type === 'media' && x.error === 'net::ERR_ABORTED',
          ),
          'metadata/seek cancellation was not exercised',
        )
        assert.deepEqual(
          unexpected,
          [],
          'legitimate decoded media seek was rejected',
        )
        assert.deepEqual(statuses, [])
      }
    } else {
      if (scenario === 'broken') await brokenFailure
      else if (scenario !== 'inert')
        await page.waitForFunction(() => song.error !== null)
      await assert.rejects(
        media.verify(),
        /media error|network failure|decoded playback|full music fetch/,
      )
      if (scenario === 'missing')
        assert.ok(
          statuses.includes(404),
          'missing media HTTP404 was not retained',
        )
      if (scenario === 'broken')
        assert.ok(unexpected.length, 'broken transport must remain a failure')
    }
    await context.close()
    console.log('PASS native media:', scenario)
  }
} finally {
  await browser.close()
  for (const timer of timers) clearTimeout(timer)
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
