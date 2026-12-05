# Shifting Sands immutable release

Use Node 26 and the committed lockfile:

```sh
npm ci
node --test .funnygames/*.test.mjs
node .funnygames/almanac.mjs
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

The 16 original-quality Almanac pictures are versioned assets under
`.funnygames/almanac/`. They are real renders made by the unchanged upstream
baker from the game's scenes, not placeholders. Its page-error and nonblank-image
checks still apply when generating them. The manifest records each JPEG's
SHA-256/size, full source commit, capture time, viewport/output size and the
render-input fingerprint. The game remains MIT and the rendered Kenney models
remain CC0; original notices ship in `LICENSE.txt` and `assets/licenses/`.

CI validates every image and its provenance before the game tests, then copies
only verified bytes into the ignored `.almanac/` directory for the original Vite
plugin. It never starts screenshot generation. This avoids repeating a GPU-heavy
art-authoring task on every workflow or release commit while preserving the
same images and runtime paths. The 30-minute job budget is unchanged.

A renderer, content, visual asset, staging or dependency change makes the artwork
stale and fails the build with the refresh command. The fingerprint covers tracked
`src/`, `public/`, root `index.html`, the original baker/staging/text compiler, Vite/TypeScript configuration,
and normalized dependency declarations/lock entries. Generated `.gen.ts` text is
rebuilt from the hashed YAML/compiler inputs. Documentation, tests, workflow
files, release IDs, output directories and version-only package metadata are
excluded. Source commit provenance is informational; identical rendering inputs
remain valid across later commits. The current deployment contract requires the
16 upstream staged IDs and their exact `<id>.jpg` filenames.

To refresh after a visual change, install locked dependencies and Chromium first:

```sh
npm ci
npx playwright install --with-deps chromium
node .funnygames/refresh-almanac.mjs
```

Stage newly added rendering inputs before refreshing. The single refresh command
runs the original full-quality 1280x800 baker (640x400 output) with one browser
worker, checks that inputs stayed unchanged during capture, validates all 16
images, and replaces the versioned set and manifest. Commit the changed visual
source and `.funnygames/almanac/` together. A failed bake retains the previous
versioned set; a stale set is never silently accepted by a release. This is an
explicit asset-generation step, like updating any other committed game artwork.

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
workers. It installs Chromium for browser verification, freezes the built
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

This requires a completed immutable `dist/`, its prepared `.almanac/` input, and the infra
Playwright/browser dependencies. It compiles a second Vite artifact with a new
release base in a temporary directory, exercises the shared gameplay profile,
then verifies saved settings and the player-steered ship position in that
second artifact. Every runtime request must stay under the active release
prefix; missing assets and external requests fail verification. Set
`GAME_VERIFY_TRACE=1` to log read-only state while diagnosing a failure.

The keyboard verifier waits for each real title/menu/dialogue state change rather
than assuming a fixed number of animation frames sampled the key. Conversations
use the original Backspace show-all action while typing, then Enter for every
line and the final reply. Each input has a bounded acknowledgement wait and the
dialogue has a finite action limit; time spent in earlier phases cannot consume
a later conversation's budget. Inert input still fails with its last state.

Run the deterministic input acknowledgement contract against the production conversation
state machine and the selected infra helper:

```sh
node .funnygames/check-input-timing.mjs /path/to/funny-games-infra
```

For an actual slow-render comparison, the two-release fixture supports
`GAME_VERIFY_CPU_RATE=1..8`, `GAME_VERIFY_BURN_MS=0..40` (the game's own capped
burn option), and `GAME_VERIFY_TRACE=1`. These affect CPU/render timing only.
`GAME_VERIFY_CHECK_MODULE=/absolute/path/to/check.mjs` selects an older checker
for controlled comparisons; the default uses the supplied infra checkout.

Music verification observes the original Audio elements without changing their
source, playhead, gain or game state. Chromium can cancel a media request while
reading Ogg tail metadata, seeking or replacing a source. Only same-release
music media cancellations are considered: they need successful HTTP evidence, decoded playback of the same URL and an independent
full body fetch. Queued lifecycle-event timing does not determine asset validity. HTTP errors, decoder errors, connection failures and non-media
cancellations still fail. Streaming music has this dedicated check rather than
requiring every redundant byte-range request to finish before navigation.

The exact-object fixture supports GET/HEAD and single HTTP byte ranges, matching
R2 media delivery. During a release switch each asset must belong to the release
of its requesting document; the old document can finish teardown requests until
navigation commits. The new document cannot use old-release assets.

Run the real browser regression (metadata/seek and playlist replacement, plus inert, HTTP404,
broken transport, corrupt media and non-media cancellation cases):

```sh
node .funnygames/check-media.mjs /path/to/funny-games-infra
```

Reference: [HTML media loading](https://html.spec.whatwg.org/multipage/media.html#dom-media-load)
and [Cloudflare range requests](https://developers.cloudflare.com/cache/reference/range-requests/).

The original game suite and the build/browser job run on separate runners in
parallel. Publish depends on successful results from both jobs; no tests are
removed. Opening skips can synchronously construct an entire new rendered world,
so that transition uses the initial-startup readiness budget (180 seconds).
Ordinary acknowledged dialogue/menu inputs retain a 30-second bound.

Logical state checks poll on a 50 ms timer, independently of animation-frame
presentation. A stalled GPU presentation cannot hide completed logic from the
checker. The separate compositor-image checks still require the actual rendered
scene; an inert logical state retains its normal timeout.
