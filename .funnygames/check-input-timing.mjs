// Input acknowledgement contract against the real upstream conversation state machine.
// Usage: node .funnygames/check-input-timing.mjs /path/to/funny-games-infra
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { newTalk, stepTalk, lineOf } from '../src/sim/conversation.ts'
const { finishSandsConversation } = await import(
  pathToFileURL(
    path.join(path.resolve(process.argv[2]), 'tools/game-checks-sands.mjs'),
  )
)
const signature = (state) =>
  JSON.stringify(state && [state.node, state.line, state.phase])
function renderer({ ignoresInput = false } = {}) {
  const definition = {
    start: 'sailTips',
    nodes: {
      sailTips: {
        id: 'sailTips',
        message: true,
        speaker: { role: 'mayor', vi: 0 },
        lines: Array.from(
          { length: 6 },
          (_, i) => `Real production conversation line ${i + 1}`,
        ),
        choices: [{ id: 'sail', label: 'Set sail', act: 'sailTips' }],
      },
    },
  }
  let state = newTalk(definition),
    raf = 0
  const actions = []
  const readTalk = async () =>
    state && {
      node: state.node,
      line: state.line,
      phase: state.phase,
      shown: state.shown,
      text: lineOf(state),
      fast: state.fast,
    }
  const press = async (key, before) => {
    actions.push(key)
    let pending = true
    // Rendering/input sampling is deliberately much slower than RAF callbacks.
    // Only the real production engine may advance node/line/phase.
    for (let i = 0; i < 64; i++) {
      raf++
      if (raf % 7 === 0 && pending && !ignoresInput) {
        const result = stepTalk(
          state,
          { confirm: key === 'Enter', skip: key === 'Backspace' },
          1 / 60,
        )
        if (result.done) state = null
        pending = false
      }
      if (signature(await readTalk()) !== signature(before)) return
    }
    throw new Error(`Unacknowledged ${key}: ${signature(await readTalk())}`)
  }
  return { readTalk, press, actions }
}

test('six-line talk waits for state changes when input samples every seven frames', async () => {
  const slow = renderer()
  await finishSandsConversation(slow)
  assert.equal(await slow.readTalk(), null)
  assert.equal(slow.actions[0], 'Backspace')
  assert.equal(slow.actions.filter((key) => key === 'Enter').length, 7)
})

test('unresponsive dialogue still fails with its action and last state', async () => {
  const inert = renderer({ ignoresInput: true })
  await assert.rejects(
    finishSandsConversation(inert),
    /Unacknowledged Backspace.*sailTips/,
  )
  assert.notEqual(await inert.readTalk(), null)
})

test('a driver reporting success without semantic progress is rejected', async () => {
  const inert = renderer()
  await assert.rejects(
    finishSandsConversation({
      readTalk: inert.readTalk,
      press: async () => {},
    }),
    /did not advance.*sailTips/,
  )
})
