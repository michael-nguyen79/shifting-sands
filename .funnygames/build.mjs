import { spawnSync } from 'node:child_process'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepareAlmanac } from './almanac.mjs'

export function releaseEnvironment(env = process.env) {
  const releaseId = env.GAME_RELEASE_ID
  if (
    typeof releaseId !== 'string' ||
    releaseId !== releaseId.trim() ||
    !/^[a-f0-9]{40}-[1-9][0-9]*-[1-9][0-9]*$/.test(releaseId)
  ) {
    throw new Error(
      'GAME_RELEASE_ID must be {lowercase sha40}-{positive run id}-{positive attempt}.',
    )
  }
  const basePath = env.GAME_BASE_PATH
  if (basePath !== `/releases/${releaseId}/`)
    throw new Error(
      'GAME_BASE_PATH must exactly match /releases/{GAME_RELEASE_ID}/.',
    )
  return { releaseId, basePath }
}

export async function finalizeRelease(root, { basePath }) {
  const output = path.join(root, 'dist')
  const indexFile = path.join(output, 'index.html')
  const index = (await readFile(indexFile, 'utf8')).replace(
    /(<(?:script|link)\b[^>]*\b(?:src|href)=")([^"]+)(")/g,
    (match, before, asset, after) => {
      const resolved = new URL(asset, `https://release.invalid${basePath}`)
      if (
        resolved.origin !== 'https://release.invalid' ||
        !resolved.pathname.startsWith(basePath)
      )
        throw new Error(`Built asset must use the release directory: ${asset}`)
      return (
        before + resolved.pathname + resolved.search + resolved.hash + after
      )
    },
  )
  await writeFile(indexFile, index)
  await copyFile(path.join(root, 'LICENSE'), path.join(output, 'LICENSE.txt'))
  const manifestFile = path.join(output, 'manifest.webmanifest')
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
  manifest.start_url = 'index.html'
  manifest.scope = './'
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
}

function compile(root, args, env) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(
      `Release compilation failed (${result.signal ?? result.status}).`,
    )
}

async function build() {
  const release = releaseEnvironment()
  const root = fileURLToPath(new URL('../', import.meta.url))
  // Use upstream's standalone plugins and verified, versioned in-game artwork.
  // Source/asset/dependency changes require an explicit artwork refresh.
  const env = { ...process.env, ITCH: '1', FUZZYWORLD_CI: '1' }
  compile(
    root,
    ['--experimental-strip-types', '--no-warnings', 'tools/contentText.ts'],
    env,
  )
  compile(root, ['node_modules/typescript/bin/tsc', '--noEmit'], env)
  await prepareAlmanac(root)
  compile(
    root,
    [
      'node_modules/vite/bin/vite.js',
      'build',
      '--base',
      release.basePath,
      '--outDir',
      'dist',
    ],
    env,
  )
  await finalizeRelease(root, release)
}

if (import.meta.main) await build()
