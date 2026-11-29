/**
 * dsh-combo — Sound Frequency & Audio Synthesis Mathematics.
 *
 * Pure musical scale and waveform synthesis parameters, decoupled from AudioContext.
 */

export const TIER_PITCHES = Object.freeze({
  calm: 330,      // E4
  warm: 392,      // G4
  hot: 440,       // A4
  blaze: 523.25,  // C5
  rainbow: 659.25, // E5
})

export const PENTATONIC_FREQUENCIES = Object.freeze([
  261.63, // C4
  293.66, // D4
  329.63, // E4
  392.00, // G4
  440.00, // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.00, // A5
  1046.50 // C6
])

/**
 * Compute the base musical frequency for a given combo tier.
 */
export function pitchForTier(tier) {
  return TIER_PITCHES[tier] ?? TIER_PITCHES.calm
}

/**
 * Compute the melodic rising pentatonic frequency for a streak.
 */
export function melodicPitchForStreak(streak) {
  const index = Math.min(Math.max(streak, 0), PENTATONIC_FREQUENCIES.length - 1)
  return PENTATONIC_FREQUENCIES[index]
}

/**
 * Return click transient frequency for keyboard switch theme.
 */
export function keyboardClickFrequency(tier) {
  const boost = tier === 'rainbow' ? 800 : tier === 'blaze' ? 600 : tier === 'hot' ? 400 : tier === 'warm' ? 200 : 0
  return 3400 + boost
}
