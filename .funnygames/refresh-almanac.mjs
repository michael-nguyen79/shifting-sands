import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { rendererInputFingerprint, writeAlmanacCache } from './almanac.mjs'

const root = path.resolve(import.meta.dirname, '..')
const output = await mkdtemp(path.join(os.tmpdir(), 'sands-almanac-refresh-'))
const env = {
  ...process.env,
  ITCH: '1',
  FUZZYWORLD_CI: '',
  ALMANAC_JOBS: '1',
  ALMANAC_Q: '0.78',
  ALMANAC_OUT: output,
}
function run(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(
      `Artwork refresh failed (${result.signal ?? result.status}); previous versioned pictures were retained.`,
    )
}
try {
  run(['--experimental-strip-types', '--no-warnings', 'tools/contentText.ts'])
  const inputSha256 = await rendererInputFingerprint(root)
  run(['tools/bake-almanac.mjs'])
  const manifest = await writeAlmanacCache(root, output, { inputSha256 })
  console.log(
    `Refreshed ${manifest.pictures.length} original-quality Almanac pictures from ${manifest.sourceRevision}; render inputs ${manifest.inputSha256}`,
  )
} finally {
  await rm(output, { recursive: true, force: true })
}
