/**
 * Pure Logic & Pipeline Tests.
 * Tests Event Normalizer, State Machine, Tier calculations, and Audio math
 * in 100% isolation without DOM, React, or Cordis dependencies.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  foldCombo,
  normalizeSessionEvent,
  tierOf,
  clampNumber,
  formatComboNumber,
  toComboView,
  ComboStateSchema,
  ComboViewSchema,
} from '../src/state.js'
import {
  pitchForTier,
  melodicPitchForStreak,
  keyboardClickFrequency,
} from '../src/audio.js'
import {
  TIERS,
  PRESETS,
  COLOR_THEMES,
  SOUND_THEMES,
} from '../src/presets.js'

test('Event Normalizer extracts clean thought facts', () => {
  const rawEvent = {
    type: 'assistant/message',
    time: 1000,
    data: { turn: 1, step: 2, interrupted: false },
    surfaceOp: 'append',
  }
  const norm = normalizeSessionEvent(rawEvent)
  assert.deepEqual(norm, {
    kind: 'thought',
    thoughtKey: '1:2',
    name: '思考',
    time: 1000,
  })
})

test('Event Normalizer ignores compaction replaces and interrupted messages', () => {
  assert.equal(normalizeSessionEvent(null), null)
  assert.equal(normalizeSessionEvent({ type: 'assistant/message', surfaceOp: { op: 'replace' } }), null)
  assert.equal(normalizeSessionEvent({ type: 'assistant/message', data: { interrupted: true } }), null)
})

test('tierOf correctly determines tier thresholds', () => {
  assert.equal(tierOf(0).id, 'calm')
  assert.equal(tierOf(9).id, 'calm')
  assert.equal(tierOf(10).id, 'warm')
  assert.equal(tierOf(19).id, 'warm')
  assert.equal(tierOf(20).id, 'hot')
  assert.equal(tierOf(49).id, 'hot')
  assert.equal(tierOf(50).id, 'blaze')
  assert.equal(tierOf(500).id, 'blaze')
  assert.equal(tierOf(1_000_000).id, 'rainbow')
  assert.equal(tierOf(5_000_000).id, 'rainbow')
})

test('formatComboNumber formats counts >= 1M with metric letters M and B', () => {
  assert.equal(formatComboNumber(0), '0')
  assert.equal(formatComboNumber(999), '999')
  assert.equal(formatComboNumber(999999), '999999')
  assert.equal(formatComboNumber(1_000_000), '1M')
  assert.equal(formatComboNumber(1_200_000), '1.2M')
  assert.equal(formatComboNumber(1_250_000), '1.25M')
  assert.equal(formatComboNumber(10_000_000), '10M')
  assert.equal(formatComboNumber(1_000_000_000), '1B')
  assert.equal(formatComboNumber(2_500_000_000), '2.5B')
})

test('clampNumber enforces inclusive boundaries and parses numeric strings', () => {
  assert.equal(clampNumber('42', 0, 10, 100), 42)
  assert.equal(clampNumber(5, 0, 10, 100), 10)
  assert.equal(clampNumber(200, 0, 10, 100), 100)
  assert.equal(clampNumber('invalid', 15, 10, 100), 15)
})

test('Audio math computes tier base pitch and melodic pentatonic scales', () => {
  assert.equal(pitchForTier('calm'), 330)
  assert.equal(pitchForTier('warm'), 392)
  assert.equal(pitchForTier('hot'), 440)
  assert.equal(pitchForTier('blaze'), 523.25)
  assert.equal(pitchForTier('rainbow'), 659.25)

  assert.equal(melodicPitchForStreak(0), 261.63) // C4
  assert.equal(melodicPitchForStreak(5), 523.25) // C5
  assert.equal(melodicPitchForStreak(10), 1046.50) // C6

  assert.equal(keyboardClickFrequency('calm'), 3400)
  assert.equal(keyboardClickFrequency('blaze'), 4000)
  assert.equal(keyboardClickFrequency('rainbow'), 4200)
})

test('Presets and themes are frozen immutable data structures', () => {
  assert.ok(Object.isFrozen(PRESETS))
  assert.ok(Object.isFrozen(COLOR_THEMES))
  assert.ok(Object.isFrozen(SOUND_THEMES))
  assert.ok(Object.isFrozen(TIERS))
})
