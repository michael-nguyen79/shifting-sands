# Shifting Sands immutable release

Use Node 26 and the committed lockfile:

```sh
npm ci
node --test .funnygames/*.test.mjs
VITEST_MAX_WORKERS=2 FUZZYWORLD_CI=1 npm test
npx playwright install --with-deps chromium
GAME_RELEASE_ID="${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" \
GAME_BASE_PATH="/releases/${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}/" \
node .funnygames/build.mjs
```

The adapter rejects malformed SHA40/run/attempt values and any mismatched base
before touching output. It uses upstream's `ITCH=1` standalone Vite plugins,
the original content-text compiler and TypeScript check. Private Fuzzyworld
publishing tools are unnecessary; developers who install that private plugin
can still use it through the optional Vite configuration import.

The original Almanac bake renders all 16 pictures from the game's own scenes
before Vite builds. Chromium must be installed first. The adapter explicitly
clears `FUZZYWORLD_CI` for this stage and uses `ALMANAC_JOBS=1`: skipping the bake
leaves real runtime image requests unanswered. Other compilation stages retain
CI behavior. Bake failures fail the release; no placeholder art or missing-image
fallback is added. Generated `.almanac/` files stay out of Git.

Publish only `dist/` under the exact immutable release prefix; `index.html` is
the entry point. The adapter scopes HTML dependencies and the web manifest to
that directory. Runtime models, fonts, portraits, UI sprites, music/MIDI,
soundfont and audio worklet are bundled locally. No service worker, backend,
account or runtime CDN is required. The original MIT notice is copied to
`LICENSE.txt`; all original model, font, engine, synthesizer and music notices
remain under `assets/licenses/`.

The original origin-wide saves remain unchanged: `shift.settings.v1` and
`shifting-sands:*` localStorage records, including per-seed run, map, story,
Almanac and world progress. Release IDs never enter save keys. Keep the same
game host across releases. Starting a new game still resets the game through
its original confirmation and opening; Resume retains the saved ship.

The R2 workflow tests PRs without production secrets and bounds Vitest to two
workers. It installs Chromium before the real artwork bake, freezes the built
artifact, runs the shared exact-object gameplay check, and passes that same
artifact to the publisher on main. All shared infra references pin the same
reviewed full SHA. Vitest explicitly excludes `.funnygames/**` because those
adapter tests use Node's test runner.

The shared `checkShiftingSands` starts New game from the actual title menu,
skips opening phases with Backspace, completes the mayor and first-sail
conversations with Enter, selects Set sail, and verifies ship displacement and
turning from arrow-key input. It changes Invert in the real pause menu, checks
saved settings and run position after reload, and chooses Resume. The harness
uses upstream's `?title&quality=low` options because browser automation otherwise
skips the title and software WebGL needs the low preset. The quality override
is explicitly verified to leave the saved quality preference unchanged. No
simulation or progression mutation hooks are called.

For two independently compiled release prefixes on one host:

```sh
node .funnygames/verify.mjs /path/to/funny-games-infra
```

This requires a completed immutable `dist/`, its `.almanac/` bake, and the infra
Playwright/browser dependencies. It compiles a second Vite artifact with a new
release base in a temporary directory, exercises the shared gameplay profile,
then verifies saved settings and the player-steered ship position in that
second artifact. Every runtime request must stay under the active release
prefix; missing assets and external requests fail verification. Set
`GAME_VERIFY_TRACE=1` to log read-only state while diagnosing a failure.
