import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const refresh =
  'Run node .funnygames/refresh-almanac.mjs and commit .funnygames/almanac/.'
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const canonical = (value) =>
  JSON.stringify(value, (_, child) =>
    child && !Array.isArray(child) && typeof child === 'object'
      ? Object.fromEntries(
          Object.entries(child).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : child,
  )
function invalid(message) {
  throw new Error(`Almanac artwork ${message}. ${refresh}`)
}
async function regular(file) {
  if (!(await lstat(file)).isFile()) invalid('must contain regular files')
  return readFile(file)
}

// Git-tracked render inputs only: no generated .gen.ts, output, tests, workflow,
// docs, release identity or version-only metadata. Dependency entries stay pinned.
export async function rendererInputFingerprint(root) {
  const { stdout } = await exec(
    'git',
    [
      'ls-files',
      '-z',
      '--',
      'src',
      'public',
      'index.html',
      'tools/almanacPictures.ts',
      'tools/bake-almanac.mjs',
      'tools/contentText.ts',
      'vite.config.ts',
      'tsconfig.json',
      'package.json',
      'package-lock.json',
    ],
    { cwd: root, maxBuffer: 4 * 1024 * 1024 },
  )
  const names = stdout
    .split('\0')
    .filter(
      (name) =>
        name &&
        !name.endsWith('.gen.ts') &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(name) &&
        !name.includes('/__tests__/'),
    )
    .sort()
  if (!names.length) invalid('has no tracked render inputs')
  const inputs = []
  for (const name of names) {
    let bytes = await regular(path.join(root, name))
    if (name === 'package.json') {
      const pkg = JSON.parse(bytes)
      bytes = canonical({
        type: pkg.type,
        dependencies: pkg.dependencies,
        devDependencies: pkg.devDependencies,
        overrides: pkg.overrides,
      })
    } else if (name === 'package-lock.json') {
      const lock = JSON.parse(bytes)
      bytes = canonical({
        lockfileVersion: lock.lockfileVersion,
        packages: Object.fromEntries(
          Object.entries(lock.packages ?? {}).filter(([name]) => name !== ''),
        ),
        dependencies: lock.dependencies,
      })
    }
    inputs.push([name, sha256(bytes)])
  }
  return sha256(JSON.stringify(inputs))
}

export const ALMANAC_IDS = Object.freeze(
  [
    'villages',
    'marinas',
    'pirates',
    'pirateLine',
    'trains',
    'traders',
    'liners',
    'skiffs',
    'ghost',
    'cats',
    'housecats',
    'herds',
    'sandfish',
    'storms',
    'races',
    'finds',
  ].sort(),
)

export async function validateAlmanac(root) {
  try {
    const directory = path.join(root, '.funnygames/almanac')
    const manifest = JSON.parse(
      await regular(path.join(directory, 'manifest.json')),
    )
    if (
      manifest.schemaVersion !== 1 ||
      manifest.inputRulesVersion !== 1 ||
      !/^[a-f0-9]{40}$/.test(manifest.sourceRevision ?? '') ||
      !Number.isFinite(Date.parse(manifest.capturedAt))
    )
      invalid('has invalid provenance')
    const capture = manifest.capture
    if (
      capture?.tool !== 'tools/bake-almanac.mjs' ||
      capture.viewport?.width !== 1280 ||
      capture.viewport?.height !== 800 ||
      capture.output?.width !== 640 ||
      capture.output?.height !== 400
    )
      invalid('has invalid capture provenance')
    if (manifest.inputSha256 !== (await rendererInputFingerprint(root)))
      invalid('is stale for these render inputs')
    const ids = ALMANAC_IDS
    if (
      !Array.isArray(manifest.pictures) ||
      manifest.pictures.length !== ids.length ||
      new Set(manifest.pictures.map((p) => p.id)).size !== ids.length
    )
      invalid('has incomplete or duplicate picture records')
    const images = new Map()
    for (const id of ids) {
      const record = manifest.pictures.find((p) => p.id === id)
      if (!record || record.file !== `${id}.jpg`)
        invalid('has an invalid picture filename')
      const bytes = await regular(path.join(directory, record.file))
      if (
        bytes.length !== record.size ||
        sha256(bytes) !== record.sha256 ||
        bytes[0] !== 255 ||
        bytes[1] !== 216
      )
        invalid(`failed the checksum for ${id}`)
      images.set(record.file, bytes)
    }
    const expected = ['manifest.json', ...images.keys()].sort()
    if (
      JSON.stringify((await readdir(directory)).sort()) !==
      JSON.stringify(expected)
    )
      invalid('contains unexpected picture files')
    return { manifest, images }
  } catch (error) {
    if (error.message.includes(refresh)) throw error
    throw new Error(
      `Almanac artwork cannot be validated (${error.message}). ${refresh}`,
      { cause: error },
    )
  }
}

export async function prepareAlmanac(root) {
  const { manifest, images } = await validateAlmanac(root)
  const { version } = JSON.parse(
    await readFile(path.join(root, 'package.json')),
  )
  const output = path.join(root, '.almanac')
  // Validate every byte first, then give the existing Vite plugin its usual input.
  await rm(output, { recursive: true, force: true })
  await mkdir(output, { recursive: true })
  for (const [file, bytes] of images)
    await writeFile(path.join(output, file), bytes)
  await writeFile(
    path.join(output, 'manifest.json'),
    JSON.stringify({
      version,
      build: manifest.sourceRevision,
      baked: manifest.capturedAt,
      pictures: Object.fromEntries(
        manifest.pictures.map((p) => [p.id, manifest.capturedAt]),
      ),
    }) + '\n',
  )
  return manifest
}

export async function writeAlmanacCache(
  root,
  baked,
  { inputSha256, capturedAt = new Date().toISOString() } = {},
) {
  const fingerprint = await rendererInputFingerprint(root)
  if (inputSha256 !== fingerprint)
    invalid('render inputs changed during capture')
  const ids = ALMANAC_IDS
  const images = new Map()
  for (const id of ids) {
    const bytes = await regular(path.join(baked, `${id}.jpg`))
    if (bytes[0] !== 255 || bytes[1] !== 216) invalid(`is not a JPEG for ${id}`)
    images.set(`${id}.jpg`, bytes)
  }
  const { stdout } = await exec('git', ['rev-parse', 'HEAD'], { cwd: root })
  const manifest = {
    schemaVersion: 1,
    inputRulesVersion: 1,
    inputSha256: fingerprint,
    sourceRevision: stdout.trim(),
    capturedAt,
    capture: {
      tool: 'tools/bake-almanac.mjs',
      viewport: { width: 1280, height: 800 },
      output: { width: 640, height: 400 },
    },
    notice:
      'Real in-game renders. Game: MIT; Kenney models: CC0. See LICENSE and public/assets/licenses/.',
    pictures: ids.map((id) => {
      const file = `${id}.jpg`,
        bytes = images.get(file)
      return { id, file, size: bytes.length, sha256: sha256(bytes) }
    }),
  }
  const directory = path.join(root, '.funnygames/almanac')
  await rm(directory, { recursive: true, force: true })
  await mkdir(directory, { recursive: true })
  for (const [file, bytes] of images)
    await writeFile(path.join(directory, file), bytes)
  await writeFile(
    path.join(directory, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  )
  await validateAlmanac(root)
  return manifest
}

if (import.meta.main) {
  const { manifest } = await validateAlmanac(
    path.resolve(import.meta.dirname, '..'),
  )
  console.log(
    `Validated ${manifest.pictures.length} real Almanac pictures for render inputs ${manifest.inputSha256}`,
  )
}
