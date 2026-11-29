/**
 * dsh-combo — Host half.
 *
 * The only Host responsibility is to keep ONE per-session value that answers:
 * "how many model steps and tool calls has the current agent turn completed?"
 *
 * It is a session projection unit (`ctx.sessionProjections`), so the framework
 * drives it over committed session events and serves it to the browser as a
 * wire view. The Client never folds session events itself.
 *
 * Combo semantics (this plugin's product boundary):
 *   1. completed model step or tool call = +1 combo          (events `assistant/message` and `tool/call`, never stream deltas)
 *   2. one turn   = one combo session (close on `turn/start` and `turn/end`)
 *   3. no time decay unless opted in  (`expireMs`; 0 keeps it purely turn-based)
 *
 * Two features deliberately live on the Client instead of here:
 *   - `pin` (keep the combo across turns) is a display-level streak. A projection
 *     publishes only when a committed event drives it, so the Host could never
 *     push a pin toggle to the browser; keeping the streak client-side is what
 *     makes it the single source of truth for the number it paints.
 *   - sound, which is pure presentation.
 *
 * This file imports one thing: the Config schema. DSH resolves
 * `@deepseek-ai/*` peers from the running installation, so an out-of-tree
 * bundle shares the host's Schemastery instance instead of installing its own.
 * Configuration is still clamped field by field below, because profile patches
 * are user-authored YAML.
 */

import z from '@deepseek-ai/schemastery'
import {
  CONFIG_DEFAULTS,
} from './src/presets.js'
import {
  publicConfig,
  foldCombo,
  toComboView,
  formatComboNumber,
  ComboStateSchema,
  ComboViewSchema,
  plain,
  normalizeToolNames,
  projectionExpireMs,
} from './src/state.js'

export {
  CONFIG_DEFAULTS,
  publicConfig,
  foldCombo,
  toComboView,
  formatComboNumber,
  ComboStateSchema,
  ComboViewSchema,
}

const PLUGIN_ID = 'dsh-combo'
const PROJECTION_KEY = 'dshCombo'
const CONFIG_ROUTE = '/dsh-combo/config'
const CONFIG_REVISION = 7

/**
 * Row-config schema.
 *
 * DSH derives a plugin's editable configuration from the `Config` this module
 * exports, and only fields marked `.volatile()` are accepted: a volatile field
 * is parsed into a stable reference that the loader commits in place, so a save
 * from the Plugins page applies without remounting the row. Every field is
 * volatile — the HUD is pure presentation, and a saved setting should be
 * visible at once.
 *
 * Schemas use typed unions (e.g. `z.union([z.number(), z.string()])`) with
 * explicit human-readable descriptions, ensuring DSH Config inspection
 * (`Config.listConfigs`) generates rich metadata while tolerating YAML quoted
 * values.
 */
const boolField = (def, desc) => z.union([z.boolean(), z.string()]).default(def).description(desc).volatile()
const numField = (def, desc) => z.union([z.number(), z.string()]).default(def).description(desc).volatile()
const strField = (def, desc) => z.string().default(def).description(desc).volatile()
const arrField = (def, desc) => z.array(z.string()).default(def).description(desc).volatile()

export const Config = z.object({
  enabled: boolField(CONFIG_DEFAULTS.enabled, 'Toggle the combo HUD overlay display'),
  includeSubagents: boolField(CONFIG_DEFAULTS.includeSubagents, 'Include subagents streaming output and tool calls into active combo'),
  comboMode: strField(CONFIG_DEFAULTS.comboMode, 'Combo calculation mode: hybrid | tokens | tools'),
  tokensPerCombo: numField(CONFIG_DEFAULTS.tokensPerCombo, 'Streaming tokens required per combo increment (1-100)'),
  showToolName: boolField(CONFIG_DEFAULTS.showToolName, 'Show active tool name or "思考" label under the combo counter'),
  animation: strField(CONFIG_DEFAULTS.animation, 'Visual motion intensity: off | normal | strong'),
  particles: boolField(CONFIG_DEFAULTS.particles, 'Enable particle burst effects on combo hit'),
  preset: strField(CONFIG_DEFAULTS.preset, 'Visual preset: particles | fireworks | slash | aura | glitch'),
  colorTheme: strField(CONFIG_DEFAULTS.colorTheme, 'Color palette: classic | cyberpunk | sunset | matrix | frost'),
  timerMs: numField(CONFIG_DEFAULTS.timerMs, 'Combo countdown duration in milliseconds (1000-60000)'),
  powerThreshold: numField(CONFIG_DEFAULTS.powerThreshold, 'Minimum combo count required before triggering particle effects'),
  effectFrequency: numField(CONFIG_DEFAULTS.effectFrequency, 'Particle trigger interval frequency (1-20)'),
  shake: boolField(CONFIG_DEFAULTS.shake, 'Enable HUD badge shake effect on increment'),
  shakeIntensity: numField(CONFIG_DEFAULTS.shakeIntensity, 'Shake movement intensity in pixels (0-12)'),
  scale: numField(CONFIG_DEFAULTS.scale, 'HUD overall scale multiplier (0.5-2)'),
  offsetX: numField(CONFIG_DEFAULTS.offsetX, 'Horizontal screen edge offset in pixels (0-240)'),
  offsetY: numField(CONFIG_DEFAULTS.offsetY, 'Vertical screen edge offset in pixels (0-240)'),
  barHeight: numField(CONFIG_DEFAULTS.barHeight, 'Countdown progress bar height in pixels (2-16)'),
  particleCount: numField(CONFIG_DEFAULTS.particleCount, 'Particle count per burst (0-80)'),
  particleSize: numField(CONFIG_DEFAULTS.particleSize, 'Individual particle size in pixels (1-12)'),
  particleSpread: numField(CONFIG_DEFAULTS.particleSpread, 'Particle burst spread multiplier (0.25-2)'),
  effectDurationMs: numField(CONFIG_DEFAULTS.effectDurationMs, 'Burst animation duration in milliseconds (200-2500)'),
  glow: numField(CONFIG_DEFAULTS.glow, 'Aura glow intensity (0-2)'),
  accentColor: strField(CONFIG_DEFAULTS.accentColor, 'Custom accent hex color override (e.g. #38bdf8)'),
  numberColor: strField(CONFIG_DEFAULTS.numberColor, 'Custom combo number hex color override'),
  showGain: boolField(CONFIG_DEFAULTS.showGain, 'Show floating +1 gain indicator'),
  showTimer: boolField(CONFIG_DEFAULTS.showTimer, 'Show countdown progress bar'),
  position: strField(CONFIG_DEFAULTS.position, 'HUD corner position: top-right | top-left | bottom-right | bottom-left'),
  excludeTools: arrField(CONFIG_DEFAULTS.excludeTools, 'Array of tool names excluded from combo calculation'),
  expireMs: numField(CONFIG_DEFAULTS.expireMs, 'Idle gap duration in milliseconds that breaks combo (0 for pure turn-based)'),
  sound: boolField(CONFIG_DEFAULTS.sound, 'Enable synthesized Web Audio combo hits'),
  soundTheme: strField(CONFIG_DEFAULTS.soundTheme, 'Sound theme: blip | keyboard | bubble | arcade | laser | melodic'),
  soundVolume: numField(CONFIG_DEFAULTS.soundVolume, 'Audio volume level (0-1)'),
  soundFrom: numField(CONFIG_DEFAULTS.soundFrom, 'Combo count threshold to start playing audio'),
  pinPromptMs: numField(CONFIG_DEFAULTS.pinPromptMs, 'Duration to display keep-streak prompt on turn end in ms'),
  screenVignette: boolField(CONFIG_DEFAULTS.screenVignette, 'Enable immersive screen edge vignette glow at high combos'),
  recapCard: boolField(CONFIG_DEFAULTS.recapCard, 'Show turn summary recap card on combo completion'),
  showMilestones: boolField(CONFIG_DEFAULTS.showMilestones, 'Show milestone notifications (50x, 100x, etc.)'),
  showCrit: boolField(CONFIG_DEFAULTS.showCrit, 'Highlight unusually large combo increments'),
})

export const name = PLUGIN_ID

/**
 * Cordis service dependencies. `sessionProjections` gates activation; the
 * Web server is optional, so it is awaited locally with `ctx.inject` instead
 * (a profile without a Web carrier still gets the combo projection).
 */
export const inject = ['sessionProjections']

/**
 * Host plugin body.
 *
 * @param ctx - the plugin's Cordis context.
 * @param config - the resolved row config when the loader passes it.
 */
export async function apply(ctx, config) {
  // Volatile configuration is committed into the running references when a
  // settings write lands, so every read goes through the live values instead of
  // a snapshot frozen at apply time.
  const live = () => publicConfig(config ?? ctx.config)
  let lastExcludeTools
  let excluded = new Set()

  // One combo value per session, driven by the framework over committed events.
  const registration = ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 4,
    stateSchema: ComboStateSchema,
    init: () => ({ combo: 0, tool: '', lastThought: null, lastCallAt: 0, updatedAt: 0 }),
    apply: (state, event) => {
      if (!['assistant/message', 'tool/call', 'turn/start', 'turn/end'].includes(event?.type)) return state
      const raw = plain(config ?? ctx.config)
      const excludeTools = plain(raw?.excludeTools)
      // Volatile array writes publish a new value. Cache the normalized set
      // between writes, while reading the live scoring options per event.
      if (excludeTools !== lastExcludeTools) {
        lastExcludeTools = excludeTools
        excluded = new Set(normalizeToolNames(excludeTools))
      }
      return foldCombo(state, event, { excluded, expireMs: projectionExpireMs(raw?.expireMs) })
    },
    wire: { viewSchema: ComboViewSchema, view: toComboView },
  })

  // This plugin renders its own page on the Plugins page, so the settings
  // service withdraws the auto-generated form for the row. The service is
  // optional: a profile without it still gets the projection and the route.
  // The owner must be THIS plugin's fiber, not the child injection's.
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(() => {
      const fiber = ctx.fiber
      if (fiber === undefined) return undefined
      return settingsCtx.settings.configure({ auto: false }, fiber)
    }, `${PLUGIN_ID}: settings presentation`)
  })

  // The Client bundle is a static artifact and cannot read this plugin's row
  // config, so the Host publishes it over one no-store route. Serving the live
  // values keeps a saved setting visible without reloading the page.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: CONFIG_ROUTE,
      auth: 'required',
      handler: (req, res, authorizedPeer) => {
        const admission = authorizedPeer ? { peer: authorizedPeer } : ctx.get?.('connection')?.admit?.(req)
        if (admission?.peer?.principal?.kind !== 'owner') {
          res.writeHead(admission?.rejection ?? (admission?.peer ? 403 : 401), { 'Cache-Control': 'no-store' })
          res.end()
          return
        }
        if (req.method !== 'GET') {
          res.writeHead(405, { Allow: 'GET', 'Cache-Control': 'no-store' })
          res.end()
          return
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify({ revision: CONFIG_REVISION, config: live() }))
      },
    }), `${PLUGIN_ID}: config route`)
  })
  await registration
}
