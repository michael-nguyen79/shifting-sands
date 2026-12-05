import { configDefaults, defineConfig } from 'vitest/config'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { diary } from './tools/diary.ts'
import { almanacPictures } from './tools/almanacPictures.ts'
import { claudeInbox } from './tools/claudeInbox.ts'
import { contentText } from './tools/contentText.ts'

// `npm run build:itch` sets ITCH=1: relative base, and no fuzzyworld plugin (it forces /<app>/).
const itch = !!process.env.ITCH
// Private deployment tooling is optional; standalone builds and public CI only
// need Vite. Developers with the private package installed retain its plugin.
const fuzzyworldModule = 'fuzzyworld-tools/vite'
const fuzzyworld = itch ? undefined : (await import(fuzzyworldModule).catch(() => ({ default: undefined }))).default
/** Q576: the baked Almanac pictures (tools/bake-almanac.mjs; `npm run build` bakes first). */
const almanacDir = fileURLToPath(new URL('./.almanac', import.meta.url))

/** Git short sha (+ '-dirty' with uncommitted changes) for the performance report; 'unknown' when git is missing or this is not a checkout. */
function buildId(): string {
  try {
    const run = (c: string): string => execSync(c, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    return run('git rev-parse --short HEAD') + (run('git status --porcelain') ? '-dirty' : '')
  } catch {
    return 'unknown'
  }
}

/** The date (YYYY-MM-DD) of the commit built, for the About panel; 'unknown' without git. */
function buildDate(): string {
  try { return execSync('git log -1 --format=%cs', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return 'unknown' }
}
/** Q363 (Pavel, 2026-11-16: saw-teeth along the dune ridges at night): the engine's lit shader applies the sun's shadow everywhere a face points at the light; where the
 *  ground turns away from it (N.L near 0) the shadow map's edge follows the 2 m terrain triangles and draws teeth. This build-time patch fades the shadow out over
 *  N.L 0..k, so the terminator comes from the smooth per-vertex shading; k is read when the shader is built (`globalThis.__terminatorFade`, set by src/main.ts from
 *  TUNING.render.terminatorFade or ?terminator=<k>; 0 = the engine's own look). The build fails if the engine's shader text changes (the patch would silently miss). */
function terminatorFade() {
  const needle = 'float sh=shadow(),'
  return {
    name: 'shift-terminator-fade',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!/littlejsengine[\\/]dist[\\/]littlejs\.esm(\.min)?\.js$/.test(id)) return null
      const at = code.indexOf(needle)
      if (at < 0) throw new Error('shift-terminator-fade: the engine shader changed (no "float sh=shadow(),"); update vite.config.ts')
      let q = at - 1
      while (q >= 0 && !"'\"`".includes(code[q]!)) q--
      const Q = code[q]!, k = Q === '`' ? '${globalThis.__terminatorFade??.25}' : `${Q}+(globalThis.__terminatorFade??.25)+${Q}`
      return { code: code.slice(0, at) + `float sh=mix(1.,shadow(),smoothstep(0.,max(1e-4,${k}),nl)),` + code.slice(at + needle.length), map: null }
    },
  }
}

const pkgVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0'

/** The dev server reads package.json's version once, at start (__VERSION__ above): restart it when package.json changes (a release bump), so a long-running `npm run dev` never shows an old version (Pavel, 2026-11-18: it still said v0.0.1 after 0.2.1). */
function restartOnVersion(): import('vite').Plugin {
  return {
    name: 'restart-on-version',
    apply: 'serve',
    configureServer(server) {
      const pkg = new URL('./package.json', import.meta.url).pathname
      server.watcher.add(pkg)
      server.watcher.on('change', (f) => { if (f === pkg) void server.restart() })
    },
  }
}

/** No surprise reloads (Pavel, 2026-11-20: "the constant reloads of the page make testing impossible while agents code"): a changed source file no longer reloads the
 *  page. The modules are still invalidated (Vite does that before this hook), so the next load gets the new code; the hook drops the update and tells the page
 *  'shift:update-ready' instead, and src/dev/updateNotice.ts shows a "New version ready" banner the player can choose to reload from. Only the browser (client)
 *  environment and only files the page really uses (modules matched); index.html and a server restart (vite.config.ts, package.json) still reload as before. */
function holdReloads(): import('vite').Plugin {
  return {
    name: 'hold-reloads',
    apply: 'serve',
    enforce: 'post',
    hotUpdate({ file, modules }) {
      if (this.environment.name !== 'client' || !modules.length) return
      this.environment.hot.send({ type: 'custom', event: 'shift:update-ready', data: { file: file.split('/').slice(-2).join('/') } })
      return []
    },
  }
}

export default defineConfig({
  define: { __BUILD__: JSON.stringify(buildId()), __BUILD_DATE__: JSON.stringify(buildDate()), __VERSION__: JSON.stringify(pkgVersion) },
  base: itch ? './' : undefined,
  plugins: itch ? [contentText(), terminatorFade(), almanacPictures(almanacDir, { review: false })] : [contentText(), terminatorFade(), fuzzyworld?.(), restartOnVersion(), holdReloads(), diary(fileURLToPath(new URL('./docs/releases', import.meta.url))), almanacPictures(almanacDir), claudeInbox(fileURLToPath(new URL('./screenshots/inbox', import.meta.url)))], // (Q776: contentText compiles src/content/text/<lang>/*.yaml into <lang>.gen.ts, also on every YAML change in dev; Q609: the dev server's "send to Claude" drop, serve only; Q574: the developer diary at releases/; not in the itch build: the game links to the web copy)
  optimizeDeps: { exclude: ['littlejsengine'] }, // (dev: the engine is served as is, so the terminatorFade patch above applies to it too)
  build: { target: 'es2022', assetsInlineLimit: 0, outDir: itch ? 'dist-itch' : 'dist' },
  server: { forwardConsole: { unhandledErrors: true, logLevels: ['error', 'warn', 'info', 'log'] } },
  // Workers: half the cores locally, so the machine stays usable while the tests run (vitest's default is every core but one, which flooded a 10-core Mac to a
  // load of ~70). In CI (`FUZZYWORLD_CI`, set by fw's runner) 3: the job's container has 4 CPUs and 4 GB, but the host may report more cores. vitest itself lets
  // VITEST_MAX_WORKERS=<number> override this (a number only: it parses '50%' as 50).
  // The default timeout is 4x in CI (the slow TrueNAS box; the explicit timeouts get the same factor from test/soak.ts `ciTime`, Q443).
  // `exclude`: vitest's defaults plus `.claude/**` (Claude's git worktrees hold whole copies of the repo: a plain `npm test` would run their tests too, and `npm run docs:upgrades` would let them write docs/upgrades.md).
  test: { testTimeout: process.env.FUZZYWORLD_CI ? 120000 : 30000, maxWorkers: process.env.FUZZYWORLD_CI ? 3 : '50%', exclude: [...configDefaults.exclude, '.claude/**', '.funnygames/**'] },
})
