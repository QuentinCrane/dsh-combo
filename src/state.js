/**
 * dsh-combo — Core State Machine & Event Normalizer.
 *
 * Implements the pure, deterministic folding pipeline for combo calculation.
 * Completely decoupled from Cordis, DOM, and Network, 100% testable in pure Node.
 */

import {
  CONFIG_DEFAULTS,
  COMBO_MODES,
  ANIMATIONS,
  PRESETS,
  LEGACY_PRESETS,
  COLOR_THEMES,
  SOUND_THEMES,
  POSITIONS,
  TIERS,
  formatComboNumber,
  MAX_EXPIRE_MS,
  MAX_PIN_PROMPT_MS,
  MAX_SOUND_FROM,
} from './presets.js'

export { formatComboNumber } from './presets.js'

const NO_EXCLUSIONS = new Set()

/**
 * Unwrap volatile reference read with `.get()`.
 */
export function plain(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
}

/**
 * Clamp a numeric configuration value within bounds.
 */
export function clampNumber(value, fallback, min, max) {
  const usable = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
  if (!usable) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

export function projectionExpireMs(value) {
  return Math.round(clampNumber(plain(value), CONFIG_DEFAULTS.expireMs, 0, MAX_EXPIRE_MS))
}

export function normalizeToolNames(value) {
  if (!Array.isArray(value)) return CONFIG_DEFAULTS.excludeTools
  return [...new Set(value.filter((name) => typeof name === 'string').map((name) => name.trim().toLowerCase()).filter(Boolean))]
}

/**
 * Determine the combo tier for a given score.
 */
export function tierOf(score) {
  for (const tier of TIERS) {
    if (score >= tier.at) return tier
  }
  return TIERS[TIERS.length - 1]
}

/**
 * Event Normalizer: inspect a raw session event and extract normalized combo action.
 * Returns null if the event is ignorable, interrupted, or a non-append compaction.
 */
export function normalizeSessionEvent(event) {
  if (event === null || typeof event !== 'object') return null

  // Ignore history rewrites / compaction replacements
  if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') {
    return null
  }

  const time = typeof event.time === 'number' ? event.time : 0

  if (event.type === 'assistant/message') {
    const data = event.data
    const isStep = Number.isInteger(data?.turn) && Number.isInteger(data?.step)
    if (!isStep || data.interrupted === true) return null
    return {
      kind: 'thought',
      thoughtKey: `${data.turn}:${data.step}`,
      name: '思考',
      time,
    }
  }

  if (event.type === 'tool/call') {
    const name = typeof event.data?.name === 'string' ? event.data.name : ''
    return {
      kind: 'tool',
      thoughtKey: null,
      name,
      time,
    }
  }

  if (event.type === 'turn/start' || event.type === 'turn/end') {
    return {
      kind: 'boundary',
      type: event.type,
      time,
    }
  }

  return null
}

/**
 * State Machine: Fold one committed session event into the combo state.
 * Synchronous and pure. Returns the SAME state reference when nothing changes.
 */
export function foldCombo(state, event, options = {}) {
  const excluded = options.excluded ?? NO_EXCLUSIONS
  const expireMs = Number.isFinite(options.expireMs) ? options.expireMs : 0

  const normalized = normalizeSessionEvent(event)
  if (normalized === null) return state

  if (normalized.kind === 'thought' || normalized.kind === 'tool') {
    if (normalized.kind === 'thought' && state.lastThought === normalized.thoughtKey) {
      return state
    }
    if (normalized.kind === 'tool' && excluded.has(normalized.name.toLowerCase())) {
      return state
    }

    const at = normalized.time > 0 ? normalized.time : state.lastCallAt
    const stale = expireMs > 0 && state.combo > 0 && at - state.lastCallAt > expireMs

    return {
      ...state,
      ...(normalized.kind === 'thought' ? { lastThought: normalized.thoughtKey } : {}),
      combo: stale ? 1 : state.combo + 1,
      tool: normalized.name,
      lastCallAt: at,
      updatedAt: state.updatedAt + 1,
    }
  }

  if (normalized.kind === 'boundary') {
    if (state.combo === 0 && state.tool === '') return state
    return {
      ...state,
      combo: 0,
      tool: '',
      lastThought: null,
      lastCallAt: state.lastCallAt,
      updatedAt: state.updatedAt + 1,
    }
  }

  return state
}

/**
 * State Projection: produce the wire view for the browser.
 */
export function toComboView(state) {
  return {
    combo: state.combo,
    tool: state.tool,
    changedAt: state.lastCallAt,
  }
}

/**
 * Parse and validate configuration into the public clamped shape.
 */
export function publicConfig(cfg) {
  const source = plain(cfg)
  const raw = {}
  if (source !== null && typeof source === 'object') {
    for (const [key, value] of Object.entries(source)) raw[key] = plain(value)
  }
  return {
    enabled: raw.enabled !== false && raw.enabled !== 'false',
    includeSubagents: raw.includeSubagents !== false && raw.includeSubagents !== 'false',
    comboMode: COMBO_MODES.includes(raw.comboMode) ? raw.comboMode : CONFIG_DEFAULTS.comboMode,
    tokensPerCombo: Math.round(clampNumber(raw.tokensPerCombo, CONFIG_DEFAULTS.tokensPerCombo, 1, 100)),
    showToolName: raw.showToolName !== false && raw.showToolName !== 'false',
    animation: ANIMATIONS.includes(raw.animation) ? raw.animation : CONFIG_DEFAULTS.animation,
    particles: raw.particles !== false && raw.particles !== 'false',
    preset: PRESETS.includes(raw.preset) ? raw.preset
      : (Object.hasOwn(LEGACY_PRESETS, raw.preset) ? LEGACY_PRESETS[raw.preset] : CONFIG_DEFAULTS.preset),
    colorTheme: COLOR_THEMES.includes(raw.colorTheme) ? raw.colorTheme : CONFIG_DEFAULTS.colorTheme,
    powerThreshold: Math.round(clampNumber(raw.powerThreshold, CONFIG_DEFAULTS.powerThreshold, 0, 1000)),
    effectFrequency: Math.round(clampNumber(raw.effectFrequency, CONFIG_DEFAULTS.effectFrequency, 1, 20)),
    shake: raw.shake !== false && raw.shake !== 'false',
    shakeIntensity: clampNumber(raw.shakeIntensity, CONFIG_DEFAULTS.shakeIntensity, 0, 12),
    timerMs: clampNumber(raw.timerMs, CONFIG_DEFAULTS.timerMs, 1000, 60000),
    scale: clampNumber(raw.scale, CONFIG_DEFAULTS.scale, 0.5, 2),
    offsetX: clampNumber(raw.offsetX, CONFIG_DEFAULTS.offsetX, 0, 240),
    offsetY: clampNumber(raw.offsetY, CONFIG_DEFAULTS.offsetY, 0, 240),
    barHeight: clampNumber(raw.barHeight, CONFIG_DEFAULTS.barHeight, 2, 16),
    particleCount: Math.round(clampNumber(raw.particleCount, CONFIG_DEFAULTS.particleCount, 0, 80)),
    particleSize: clampNumber(raw.particleSize, CONFIG_DEFAULTS.particleSize, 1, 12),
    particleSpread: clampNumber(raw.particleSpread, CONFIG_DEFAULTS.particleSpread, 0.25, 2),
    effectDurationMs: clampNumber(raw.effectDurationMs, CONFIG_DEFAULTS.effectDurationMs, 200, 2500),
    glow: clampNumber(raw.glow, CONFIG_DEFAULTS.glow, 0, 2),
    accentColor: /^#[0-9a-f]{6}$/i.test(raw.accentColor) ? raw.accentColor : '',
    numberColor: /^#[0-9a-f]{6}$/i.test(raw.numberColor) ? raw.numberColor : '',
    showGain: raw.showGain !== false && raw.showGain !== 'false',
    showTimer: raw.showTimer !== false && raw.showTimer !== 'false',
    position: POSITIONS.includes(raw.position) ? raw.position : CONFIG_DEFAULTS.position,
    excludeTools: normalizeToolNames(raw.excludeTools),
    expireMs: projectionExpireMs(raw.expireMs),
    sound: raw.sound === true || raw.sound === 'true',
    soundTheme: SOUND_THEMES.includes(raw.soundTheme) ? raw.soundTheme : CONFIG_DEFAULTS.soundTheme,
    soundVolume: clampNumber(raw.soundVolume, CONFIG_DEFAULTS.soundVolume, 0, 1),
    soundFrom: Math.round(clampNumber(raw.soundFrom, CONFIG_DEFAULTS.soundFrom, 0, MAX_SOUND_FROM)),
    pinPromptMs: Math.round(clampNumber(raw.pinPromptMs, CONFIG_DEFAULTS.pinPromptMs, 0, MAX_PIN_PROMPT_MS)),
    screenVignette: raw.screenVignette === true || raw.screenVignette === 'true',
    recapCard: raw.recapCard === true || raw.recapCard === 'true',
    showMilestones: raw.showMilestones === true || raw.showMilestones === 'true',
    showCrit: raw.showCrit === true || raw.showCrit === 'true',
  }
}

export const ComboStateSchema = {
  parse(value) {
    const raw = value !== null && typeof value === 'object' ? value : {}
    const combo = Number(raw.combo)
    const lastCallAt = Number(raw.lastCallAt)
    const updatedAt = Number(raw.updatedAt)
    return {
      combo: Number.isFinite(combo) ? combo : 0,
      tool: typeof raw.tool === 'string' ? raw.tool : '',
      lastThought: typeof raw.lastThought === 'string' ? raw.lastThought : null,
      lastCallAt: Number.isFinite(lastCallAt) ? lastCallAt : 0,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    }
  },
}

export const ComboViewSchema = {
  parse(value) {
    const raw = value !== null && typeof value === 'object' ? value : {}
    const combo = Number(raw.combo)
    const changedAt = Number(raw.changedAt)
    return {
      combo: Number.isFinite(combo) ? combo : 0,
      tool: typeof raw.tool === 'string' ? raw.tool : '',
      changedAt: Number.isFinite(changedAt) ? changedAt : 0,
    }
  },
}
