import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  releaseEnvironment,
  finalizeRelease,
  bakeEnvironment,
} from './build.mjs'

const releaseId = `${'a'.repeat(40)}-123-1`
const basePath = `/releases/${releaseId}/`

test('a release requires the exact originating identity and matching base path', () => {
  assert.deepEqual(
    releaseEnvironment({
      GAME_RELEASE_ID: releaseId,
      GAME_BASE_PATH: basePath,
    }),
    { releaseId, basePath },
  )
  for (const invalid of [
    '',
    'latest',
    `${'A'.repeat(40)}-123-1`,
    `${'a'.repeat(40)}-0-1`,
    `${releaseId} `,
    `${releaseId}\n`,
  ]) {
    assert.throws(
      () =>
        releaseEnvironment({
          GAME_RELEASE_ID: invalid,
          GAME_BASE_PATH: basePath,
        }),
      /GAME_RELEASE_ID/,
    )
  }
  for (const invalid of [
    '',
    '/',
    './',
    `${basePath}../`,
    `/releases/${releaseId}-other/`,
  ]) {
    assert.throws(
      () =>
        releaseEnvironment({
          GAME_RELEASE_ID: releaseId,
          GAME_BASE_PATH: invalid,
        }),
      /GAME_BASE_PATH/,
    )
  }
})

test('release packaging keeps license and install URL within the immutable directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sands-release-'))
  try {
    await mkdir(path.join(root, 'dist'))
    await writeFile(path.join(root, 'LICENSE'), 'Original license notice\n')
    await writeFile(
      path.join(root, 'dist/index.html'),
      `<html><head><link rel="manifest" href="manifest.webmanifest"></head><script type="module" src="${basePath}assets/game.js"></script></html>`,
    )
    await writeFile(
      path.join(root, 'dist/manifest.webmanifest'),
      JSON.stringify({
        start_url: './',
        scope: './',
        icons: [{ src: 'icon-192.png' }],
      }),
    )
    await finalizeRelease(root, { basePath })
    assert.equal(
      await readFile(path.join(root, 'dist/LICENSE.txt'), 'utf8'),
      'Original license notice\n',
    )
    assert.ok(
      (await readFile(path.join(root, 'dist/index.html'), 'utf8')).includes(
        `href="${basePath}manifest.webmanifest"`,
      ),
    )
    const manifest = JSON.parse(
      await readFile(path.join(root, 'dist/manifest.webmanifest'), 'utf8'),
    )
    assert.equal(manifest.start_url, 'index.html')
    assert.equal(manifest.scope, './')
    assert.equal(manifest.icons[0].src, 'icon-192.png')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('release packaging rejects an escaped runtime dependency', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sands-release-'))
  try {
    await mkdir(path.join(root, 'dist'))
    await writeFile(
      path.join(root, 'dist/index.html'),
      '<script src="/assets/game.js"></script>',
    )
    await assert.rejects(
      finalizeRelease(root, { basePath }),
      /release directory/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the release bakes real Almanac pictures even in CI with bounded browser workers', () => {
  const env = bakeEnvironment({
    FUZZYWORLD_CI: '1',
    ALMANAC_JOBS: '40',
    ITCH: '0',
  })
  assert.equal(env.FUZZYWORLD_CI, '')
  assert.equal(env.ALMANAC_JOBS, '1')
  assert.equal(env.ITCH, '1')
})

test('paired release identity and base reject control whitespace', () => {
  for (const suffix of ['\n', '\r', '\t']) {
    const malformed = releaseId + suffix
    assert.throws(
      () =>
        releaseEnvironment({
          GAME_RELEASE_ID: malformed,
          GAME_BASE_PATH: `/releases/${malformed}/`,
        }),
      /GAME_RELEASE_ID/,
    )
  }
})

test('invalid CLI identity leaves a previous artifact untouched before compilation', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sands-invalid-cli-'))
  try {
    await mkdir(path.join(root, '.funnygames'))
    await mkdir(path.join(root, 'dist'))
    await copyFile(
      new URL('./build.mjs', import.meta.url),
      path.join(root, '.funnygames/build.mjs'),
    )
    await writeFile(path.join(root, 'dist/index.html'), 'previous artifact')
    const result = spawnSync(
      process.execPath,
      [path.join(root, '.funnygames/build.mjs')],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          GAME_RELEASE_ID: 'invalid',
          GAME_BASE_PATH: '/',
        },
      },
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, /GAME_RELEASE_ID must be/)
    assert.doesNotMatch(result.stderr, /Cannot find module/)
    assert.equal(
      await readFile(path.join(root, 'dist/index.html'), 'utf8'),
      'previous artifact',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
