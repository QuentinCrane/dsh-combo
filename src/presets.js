/**
 * dsh-combo — Shared presets, color themes, sound themes, and tier thresholds.
 * Pure constants and metadata, completely decoupled from DOM and Cordis.
 */

export const POSITIONS = Object.freeze(['top-right', 'top-left', 'bottom-right', 'bottom-left'])
export const ANIMATIONS = Object.freeze(['off', 'normal', 'strong'])
export const COMBO_MODES = Object.freeze(['hybrid', 'tokens', 'tools'])

export const PRESETS = Object.freeze(['particles', 'fireworks', 'slash', 'aura', 'glitch'])
export const LEGACY_PRESETS = Object.freeze({
  flames: 'aura',
  rift: 'slash',
  electric: 'slash',
  supernova: 'fireworks',
  aurora: 'aura',
  cyber: 'glitch',
  ripple: 'fireworks',
  comic: 'slash',
})

export const COLOR_THEMES = Object.freeze(['classic', 'cyberpunk', 'sunset', 'matrix', 'frost'])
export const SOUND_THEMES = Object.freeze(['blip', 'keyboard', 'bubble', 'arcade', 'laser', 'melodic'])

export const TIERS = Object.freeze([
  { id: 'rainbow', at: 1000000, name: '彩虹极光' },
  { id: 'blaze', at: 50, name: '炽热狂暴' },
  { id: 'hot', at: 20, name: '高能爆发' },
  { id: 'warm', at: 10, name: '渐入佳境' },
  { id: 'calm', at: 0, name: '平稳起步' },
])

/**
 * Format large combo counts with metric letter abbreviations (M, B)
 * so counters reaching into millions do not render unwieldy digit strings.
 */
export function formatComboNumber(score) {
  if (typeof score !== 'number' || !Number.isFinite(score)) return String(score ?? 0)
  if (score >= 1_000_000_000) {
    const val = (score / 1_000_000_000).toFixed(2).replace(/\.0+$|(\.[0-9]*[1-9])0+$/, '$1')
    return `${val}B`
  }
  if (score >= 1_000_000) {
    const val = (score / 1_000_000).toFixed(2).replace(/\.0+$|(\.[0-9]*[1-9])0+$/, '$1')
    return `${val}M`
  }
  return String(score)
}

export const MAX_EXPIRE_MS = 600000
export const MAX_PIN_PROMPT_MS = 60000
export const MAX_SOUND_FROM = 1000

export const CONFIG_DEFAULTS = Object.freeze({
  enabled: true,
  includeSubagents: true,
  comboMode: 'hybrid',
  tokensPerCombo: 1,
  showToolName: true,
  animation: 'normal',
  particles: true,
  preset: 'particles',
  colorTheme: 'classic',
  timerMs: 10000,
  powerThreshold: 0,
  effectFrequency: 1,
  shake: true,
  shakeIntensity: 3,
  scale: 1,
  offsetX: 18,
  offsetY: 10,
  barHeight: 7,
  particleCount: 0,
  particleSize: 4,
  particleSpread: 1,
  effectDurationMs: 820,
  glow: 1,
  accentColor: '',
  numberColor: '',
  showGain: true,
  showTimer: true,
  position: 'top-right',
  excludeTools: [],
  expireMs: 0,
  sound: false,
  soundTheme: 'blip',
  soundVolume: 0.35,
  soundFrom: 10,
  pinPromptMs: 5000,
  screenVignette: false,
  recapCard: false,
  showMilestones: false,
  showCrit: false,
})
