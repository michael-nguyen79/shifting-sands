import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { STAGING } from '../tools/almanacPictures.ts'
import {
  ALMANAC_IDS,
  rendererInputFingerprint,
  validateAlmanac,
  prepareAlmanac,
} from './almanac.mjs'

const ids = Object.keys(STAGING)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const image = Buffer.from([255, 216, 255, 224, 1, 2, 3, 4, 255, 217])
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sands-art-cache-'))
  for (const dir of [
    'src/content',
    'public/assets',
    'tools',
    '.funnygames/almanac',
  ])
    await mkdir(path.join(root, dir), { recursive: true })
  await writeFile(
    path.join(root, 'src/renderer.ts'),
    'export const color = "sand"\n',
  )
  await writeFile(path.join(root, 'public/assets/ship.glb'), 'original model')
  await writeFile(
    path.join(root, 'tools/almanacPictures.ts'),
    'export const STAGING = ' +
      JSON.stringify(Object.fromEntries(ids.map((id) => [id, {}]))) +
      '\n',
  )
  await writeFile(
    path.join(root, 'index.html'),
    '<style>canvas{filter:none}</style>',
  )
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      type: 'module',
      version: '1.0.0',
      dependencies: { engine: '1' },
    }),
  )
  await writeFile(
    path.join(root, 'package-lock.json'),
    JSON.stringify({
      version: '1.0.0',
      lockfileVersion: 3,
      packages: {
        '': { version: '1.0.0' },
        'node_modules/engine': { version: '1', integrity: 'sha512-original' },
      },
    }),
  )
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { useDefineForClassFields: false } }),
  )
  execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: root })
  execFileSync(
    'git',
    [
      'add',
      'src',
      'public',
      'tools',
      'index.html',
      'tsconfig.json',
      'package.json',
      'package-lock.json',
    ],
    { cwd: root },
  )
  const manifest = {
    schemaVersion: 1,
    inputRulesVersion: 1,
    inputSha256: await rendererInputFingerprint(root),
    sourceRevision: 'a'.repeat(40),
    capturedAt: '2026-12-04T00:00:00.000Z',
    capture: {
      tool: 'tools/bake-almanac.mjs',
      viewport: { width: 1280, height: 800 },
      output: { width: 640, height: 400 },
    },
    pictures: ids.map((id) => ({
      id,
      file: `${id}.jpg`,
      size: image.length,
      sha256: hash(image),
    })),
  }
  for (const record of manifest.pictures)
    await writeFile(path.join(root, '.funnygames/almanac', record.file), image)
  await save(root, manifest)
  return { root, manifest }
}
async function save(root, manifest) {
  await writeFile(
    path.join(root, '.funnygames/almanac/manifest.json'),
    JSON.stringify(manifest),
  )
}
async function using(run) {
  const f = await fixture()
  try {
    await run(f)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
}

test('copies all 16 verified original images to the upstream Vite input directory', () =>
  using(async ({ root }) => {
    await prepareAlmanac(root)
    assert.deepEqual(
      (await readdir(path.join(root, '.almanac')))
        .filter((file) => file.endsWith('.jpg'))
        .sort(),
      ids.map((id) => `${id}.jpg`).sort(),
    )
    assert.equal(
      JSON.parse(await readFile(path.join(root, '.almanac/manifest.json')))
        .version,
      '1.0.0',
    )
    assert.deepEqual(
      await readFile(path.join(root, '.almanac/villages.jpg')),
      image,
    )
  }))

test('rejects a changed JPEG and does not erase the previous generated input', () =>
  using(async ({ root }) => {
    await mkdir(path.join(root, '.almanac'))
    await writeFile(path.join(root, '.almanac/previous.txt'), 'previous')
    await writeFile(
      path.join(root, '.funnygames/almanac/villages.jpg'),
      'changed',
    )
    await assert.rejects(prepareAlmanac(root), /refresh-almanac/)
    assert.equal(
      await readFile(path.join(root, '.almanac/previous.txt'), 'utf8'),
      'previous',
    )
  }))

test('rejects a missing picture', () =>
  using(async ({ root }) => {
    await rm(path.join(root, '.funnygames/almanac/cats.jpg'))
    await assert.rejects(validateAlmanac(root), /refresh-almanac/)
  }))

test('rejects missing, duplicate and traversing manifest image records', () =>
  using(async ({ root, manifest }) => {
    for (const pictures of [
      manifest.pictures.slice(1),
      [...manifest.pictures, manifest.pictures[0]],
      manifest.pictures.map((p, i) =>
        i ? p : { ...p, file: '../outside.jpg' },
      ),
    ]) {
      await save(root, { ...manifest, pictures })
      await assert.rejects(validateAlmanac(root), /refresh-almanac/)
    }
  }))

test('rejects renderer, model, staging and dependency changes as stale artwork', () =>
  using(async ({ root }) => {
    for (const name of [
      'src/renderer.ts',
      'public/assets/ship.glb',
      'tools/almanacPictures.ts',
      'package-lock.json',
    ]) {
      const file = path.join(root, name),
        previous = await readFile(file)
      if (name.endsWith('.json')) {
        const lock = JSON.parse(previous)
        lock.packages['node_modules/engine'].version = '2'
        await writeFile(file, JSON.stringify(lock))
      } else
        await writeFile(
          file,
          Buffer.concat([previous, Buffer.from('\n// changed')]),
        )
      await assert.rejects(validateAlmanac(root), /stale.*refresh-almanac/i)
      await writeFile(file, previous)
    }
  }))

test('docs, workflow, generated output, versions and release IDs do not stale the artwork', () =>
  using(async ({ root, manifest }) => {
    for (const name of [
      'docs/notes.md',
      'test/example.test.ts',
      '.github/workflows/r2-release.yml',
      'src/content/en.gen.ts',
      'dist/index.html',
    ]) {
      const file = path.join(root, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, 'nonvisual change')
    }
    const pkg = JSON.parse(await readFile(path.join(root, 'package.json')))
    pkg.version = '2.0.0'
    await writeFile(path.join(root, 'package.json'), JSON.stringify(pkg))
    const lock = JSON.parse(
      await readFile(path.join(root, 'package-lock.json')),
    )
    lock.version = '2.0.0'
    lock.packages[''].version = '2.0.0'
    await writeFile(path.join(root, 'package-lock.json'), JSON.stringify(lock))
    execFileSync('git', ['add', '.'], { cwd: root })
    const old = process.env.GAME_RELEASE_ID
    process.env.GAME_RELEASE_ID = `${'b'.repeat(40)}-400002-1`
    try {
      assert.equal(await rendererInputFingerprint(root), manifest.inputSha256)
      await validateAlmanac(root)
    } finally {
      if (old === undefined) delete process.env.GAME_RELEASE_ID
      else process.env.GAME_RELEASE_ID = old
    }
  }))

test('root page canvas CSS changes invalidate the rendered artwork', () =>
  using(async ({ root }) => {
    await writeFile(
      path.join(root, 'index.html'),
      '<style>canvas{filter:grayscale(1)}</style>',
    )
    await assert.rejects(validateAlmanac(root), /stale.*refresh-almanac/i)
  }))

test('TypeScript transform configuration changes invalidate the artwork', () =>
  using(async ({ root }) => {
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { useDefineForClassFields: true } }),
    )
    await assert.rejects(validateAlmanac(root), /stale.*refresh-almanac/i)
  }))

test('the fixed artwork contract matches all original upstream staging IDs', () => {
  assert.deepEqual(ALMANAC_IDS, Object.keys(STAGING).sort())
})
