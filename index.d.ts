import type { Context } from '@deepseek-ai/cordis'
import type z from '@deepseek-ai/schemastery'

export type Position = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
export type AnimationIntensity = 'off' | 'normal' | 'strong'
export type PresetId = 'particles' | 'fireworks' | 'slash' | 'aura' | 'glitch'
export type ColorThemeId = 'classic' | 'cyberpunk' | 'sunset' | 'matrix' | 'frost'
export type SoundThemeId = 'blip' | 'keyboard' | 'bubble' | 'arcade' | 'laser' | 'melodic'
export type ComboMode = 'hybrid' | 'tokens' | 'tools'

export interface PublicConfig {
  enabled: boolean
  includeSubagents: boolean
  comboMode: ComboMode
  tokensPerCombo: number
  showToolName: boolean
  animation: AnimationIntensity
  particles: boolean
  preset: PresetId
  colorTheme: ColorThemeId
  powerThreshold: number
  effectFrequency: number
  shake: boolean
  shakeIntensity: number
  timerMs: number
  scale: number
  offsetX: number
  offsetY: number
  barHeight: number
  particleCount: number
  particleSize: number
  particleSpread: number
  effectDurationMs: number
  glow: number
  accentColor: string
  numberColor: string
  showGain: boolean
  showTimer: boolean
  position: Position
  excludeTools: string[]
  expireMs: number
  sound: boolean
  soundTheme: SoundThemeId
  soundVolume: number
  soundFrom: number
  pinPromptMs: number
  screenVignette: boolean
  recapCard: boolean
  showMilestones: boolean
  showCrit: boolean
}

export interface ComboState {
  combo: number
  tool: string
  lastThought: string | null
  lastCallAt: number
  updatedAt: number
}

export interface ComboView {
  combo: number
  tool: string
  changedAt: number
}

export interface FoldComboOptions {
  excluded?: ReadonlySet<string>
  expireMs?: number
}

export declare const name: string
export declare const inject: readonly string[]
export declare const CONFIG_DEFAULTS: PublicConfig
export declare const Config: z.Object<any>

export declare function publicConfig(cfg?: unknown): PublicConfig
export declare function foldCombo(state: ComboState, event: unknown, options?: FoldComboOptions): ComboState
export declare function toComboView(state: ComboState): ComboView
export declare function formatComboNumber(score: number): string
export declare const ComboStateSchema: { parse(value: unknown): ComboState }
export declare const ComboViewSchema: { parse(value: unknown): ComboView }

export declare function apply(ctx: Context, config?: Partial<PublicConfig>): Promise<void>
