/**
 * dsh-combo — Client half (browser bundle).
 *
 * Registers one decoration into the root-scoped `shell.overlay` slot and paints
 * the live combo counter. It combines the committed Host projection with
 * presentation-only streaming feedback for the active session.
 *
 * Three features live here rather than on the Host, by design:
 *   - `pin`: keeping a combo across turns is a display-level streak. The Host
 *     publishes only when a committed event drives its projection, so it could
 *     never push a pin toggle to the browser; keeping the streak here makes this
 *     component the single source of truth for the number it paints.
 *   - `expireMs`: the Host already restarts its run after an idle gap, so the
 *     Client only has to stop painting the abandoned value.
 *   - sound: pure presentation.
 *
 * The bundle is loaded by the Harness module loader: its factory id must equal
 * the package name, and React comes from the browser module table.
 */
window.__ModuleLoader__.load({
  id: 'dsh-combo',
  factory(require) {
    const React = require('react')
    const { useSyncExternalStore, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    const PROJECTION_KEY = 'dshCombo'
    const CONFIG_URL = '/dsh-combo/config'
    /** The Plugins-page slot for a bundle's own configuration page (keyed by package name). */
    const SETTINGS_SLOT = 'plugins.bundle.config'
    /** The settings namespace the Host serves: the row id, which is the package name. */
    const SETTINGS_NS = 'dsh-combo'
    const PIN_STORAGE_PREFIX = 'dsh-combo:pin:'
    const CUSTOM_STORAGE_KEY = 'dsh-combo:appearance'
    const PRESET_STORAGE_KEY = 'dsh-combo:preset'

    /**
     * One line-icon vocabulary for every settings surface, drawn in
     * `currentColor` so it follows the theme instead of each platform's emoji
     * font. Shapes: p = stroked path, o = stroked circle, c = filled circle,
     * r = stroked rect, f = filled rect (24×24 grid).
     */
    const GLYPHS = {
      basic: [['p', 'M4 15a8 8 0 0 1 16 0'], ['p', 'M12 15l4.2-4.2'], ['c', 12, 15, 1.4], ['p', 'M6.5 19h11']],
      effects: [['p', 'M12 3.5 13.8 9 19.5 10.5 13.8 12 12 17.5 10.2 12 4.5 10.5 10.2 9Z'], ['p', 'M18.5 16v4M16.5 18h4']],
      appearance: [['p', 'M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.7-1 1.2-1.9-.6-1.1 0-2.3 1.3-2.3h2a4 4 0 0 0 4-4c0-4.9-3.8-8.8-8.5-8.8Z'], ['c', 7.8, 11, 1.1], ['c', 10.3, 7.3, 1.1], ['c', 14.8, 7.6, 1.1]],
      sound: [['p', 'M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3']],
      display: [['r', 3, 4.5, 18, 12, 2.5], ['p', 'M8.5 20h7M12 16.5V20']],
      advanced: [['p', 'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1'], ['o', 15, 7, 2], ['o', 9, 12, 2], ['o', 17, 17, 2]],
      about: [['o', 12, 12, 8.5], ['p', 'M12 11v5.5'], ['c', 12, 7.8, 1.1]],
      all: [['p', 'M9 6.5h11M9 12h11M9 17.5h11'], ['c', 4.8, 6.5, 1.2], ['c', 4.8, 12, 1.2], ['c', 4.8, 17.5, 1.2]],
      hybrid: [['p', 'M13.5 3 5.5 13.5h6L10.5 21l8-10.5h-6Z']],
      tokens: [['p', 'M4 7.5V5h11v2.5M9.5 5v14M7.5 19h4'], ['p', 'M18 9v10M16 9h4M16 19h4']],
      tools: [['p', 'M14.6 6.4a4 4 0 0 0-5.3 5.3L4 17l3 3 5.3-5.3a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.3-.6-.6-2.3Z']],
      particles: [['c', 12, 12, 2.2], ['c', 6, 7, 1.3], ['c', 18, 6.5, 1.1], ['c', 5, 16.5, 1.1], ['c', 18.5, 17, 1.5], ['c', 12, 4, .9], ['c', 12, 20, 1]],
      fireworks: [['p', 'M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21M5.6 5.6l2.5 2.5M15.9 15.9l2.5 2.5M18.4 5.6l-2.5 2.5M8.1 15.9l-2.5 2.5'], ['c', 12, 12, 1.6]],
      slash: [['p', 'M4.5 19.5 19.5 4.5'], ['p', 'M10 20 20 10'], ['p', 'M4 14 14 4']],
      aura: [['p', 'M12 3c1.2 3.2 5.5 5.2 5.5 10.2a5.5 5.5 0 0 1-11 0c0-2.2 1-3.8 2.2-4.8 0 2 .9 3.2 2.1 3.2 0-3.1-.9-5.3 1.2-8.6Z']],
      glitch: [['p', 'M4 6.5h9M15.5 6.5H20M4 12h4M10.5 12H20M4 17.5h12M18.5 17.5H20']],
      blip: [['p', 'M6.5 16v-4.5a5.5 5.5 0 0 1 11 0V16l1.8 2H4.7Z'], ['p', 'M10 21h4']],
      keyboard: [['r', 3, 6.5, 18, 11, 2.5], ['p', 'M7 10.5h.01M10.3 10.5h.01M13.7 10.5h.01M17 10.5h.01M7.5 14h9']],
      bubble: [['o', 9.5, 14, 5], ['o', 17, 7.5, 3], ['p', 'M7.5 12.2a2.5 2.5 0 0 1 2-1.2']],
      arcade: [['r', 3, 8.5, 18, 9, 4.5], ['p', 'M7.5 11v4M5.5 13h4'], ['c', 15.5, 12, 1.1], ['c', 17.8, 14.2, 1.1]],
      laser: [['p', 'M3 12h12M3 7.5h6M3 16.5h6'], ['p', 'M16 8.5 20.5 12 16 15.5']],
      melodic: [['p', 'M9 18V6.2L19 4v11.8'], ['o', 7, 18, 2.2], ['o', 17, 15.8, 2.2]],
      play: [['p', 'M8 5.5v13l10.5-6.5Z']],
      plus: [['p', 'M12 5v14M5 12h14']],
      reset: [['p', 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3'], ['p', 'M4.5 4.5v4h4']],
      check: [['p', 'M5 12.5 10 17.5 19.5 7']],
      alert: [['p', 'M12 4 2.8 19.5h18.4Z'], ['p', 'M12 10v4'], ['c', 12, 16.8, 1]],
      rainbow: [['p', 'M3 18a9 9 0 0 1 18 0'], ['p', 'M7 18a5 5 0 0 1 10 0']],
      'top-left': [['r', 3, 4.5, 18, 15, 2.5], ['f', 5.5, 7, 5.5, 3.5, 1]],
      'top-right': [['r', 3, 4.5, 18, 15, 2.5], ['f', 13, 7, 5.5, 3.5, 1]],
      'bottom-left': [['r', 3, 4.5, 18, 15, 2.5], ['f', 5.5, 13.5, 5.5, 3.5, 1]],
      'bottom-right': [['r', 3, 4.5, 18, 15, 2.5], ['f', 13, 13.5, 5.5, 3.5, 1]],
    }

    function ComboGlyph({ name, size = 16, strokeWidth = 1.8 }) {
      const shapes = GLYPHS[name] ?? GLYPHS.effects
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block', flexShrink: 0 },
      }, shapes.map(([kind, ...args], index) => {
        if (kind === 'p') return h('path', { key: index, d: args[0] })
        if (kind === 'o') return h('circle', { key: index, cx: args[0], cy: args[1], r: args[2] })
        if (kind === 'c') return h('circle', { key: index, cx: args[0], cy: args[1], r: args[2], fill: 'currentColor', stroke: 'none' })
        if (kind === 'r') return h('rect', { key: index, x: args[0], y: args[1], width: args[2], height: args[3], rx: args[4] })
        return h('rect', { key: index, x: args[0], y: args[1], width: args[2], height: args[3], rx: args[4], fill: 'currentColor', stroke: 'none', opacity: .85 })
      }))
    }

    /** A button label with a leading glyph: keeps icon and text on one baseline. */
    function glyphLabel(name, text, size = 14) {
      return [h(ComboGlyph, { key: 'glyph', name, size }), h('span', { key: 'text' }, text)]
    }

    const zhDict = {
      'ui.thinking': '思考',
      'ui.output': '输出',
      'ui.tool': '工具',
      'ui.subagent': '子智能体',
      'ui.keepStreak': '保留连击',
      'ui.streakKept': '连击已保留',
      'ui.clickToPin': '点击保留跨轮次连击',
      'ui.pinnedActive': '已锁定（跨轮次持续累加）',
      'ui.tabs.basic': '基础设置',
      'ui.tabs.visual': '视觉特效',
      'ui.tabs.sound': '音效设置',
      'ui.tabs.rules': '连击规则',
      'ui.tabs.simulator': '模拟体验',
      'ui.presets.particles': '晶莹粒子',
      'ui.presets.fireworks': '绚烂烟花',
      'ui.presets.slash': '光刃斩击',
      'ui.presets.aura': '超赛气焰',
      'ui.presets.glitch': '赛博故障',
      'ui.themes.classic': '经典能量',
      'ui.themes.cyberpunk': '赛博霓虹',
      'ui.themes.sunset': '暮光烈阳',
      'ui.themes.matrix': '极客矩阵',
      'ui.themes.frost': '寒霜冰魄',
      'ui.sounds.blip': '电子音',
      'ui.sounds.keyboard': '机械键盘',
      'ui.sounds.bubble': '气泡音',
      'ui.sounds.arcade': '复古街机',
      'ui.sounds.laser': '激光音',
      'ui.sounds.melodic': '五度音阶',
      'ui.modes.hybrid': '混合连击',
      'ui.modes.tokens': '流式 Token',
      'ui.modes.tools': '仅工具调用',
      'ui.buttons.restoreDefaults': '恢复默认设置',
      'ui.buttons.previewHud': '🚀 预览 HUD 连击',
      'ui.buttons.audition': '试听',
      'ui.buttons.test': '测试',
      'ui.buttons.close': '关闭',
      'ui.status.saved': '已保存到 profile 配置，立即生效',
      'ui.status.error': '保存失败，已恢复当前配置',
    }

    const enDict = {
      'ui.thinking': 'Thinking',
      'ui.output': 'Output',
      'ui.tool': 'Tool',
      'ui.subagent': 'Subagent',
      'ui.keepStreak': 'Keep streak',
      'ui.streakKept': 'Streak kept',
      'ui.clickToPin': 'Click to pin combo across turns',
      'ui.pinnedActive': 'Pinned (persists across turns)',
      'ui.tabs.basic': 'General',
      'ui.tabs.visual': 'Visuals',
      'ui.tabs.sound': 'Audio',
      'ui.tabs.rules': 'Combo Rules',
      'ui.tabs.simulator': 'Simulator',
      'ui.presets.particles': 'Crystal Particles',
      'ui.presets.fireworks': 'Vibrant Fireworks',
      'ui.presets.slash': 'Blade Slash',
      'ui.presets.aura': 'Super Saiyan Aura',
      'ui.presets.glitch': 'Cyber Glitch',
      'ui.themes.classic': 'Classic Energy',
      'ui.themes.cyberpunk': 'Cyber Neon',
      'ui.themes.sunset': 'Sunset Flare',
      'ui.themes.matrix': 'Matrix Code',
      'ui.themes.frost': 'Frost Crystal',
      'ui.sounds.blip': 'Synthesizer Blip',
      'ui.sounds.keyboard': 'Mechanical Switch',
      'ui.sounds.bubble': 'Bouncy Bubble',
      'ui.sounds.arcade': 'Retro Arcade',
      'ui.sounds.laser': 'Energy Laser',
      'ui.sounds.melodic': 'Melodic Scale',
      'ui.modes.hybrid': 'Hybrid Mode',
      'ui.modes.tokens': 'Streaming Tokens',
      'ui.modes.tools': 'Tool Calls Only',
      'ui.buttons.restoreDefaults': 'Restore Defaults',
      'ui.buttons.previewHud': '🚀 Preview HUD Combo',
      'ui.buttons.audition': 'Audition',
      'ui.buttons.test': 'Test',
      'ui.buttons.close': 'Close',
      'ui.status.saved': 'Saved to profile config, live immediately',
      'ui.status.error': 'Save failed, reloaded current values',
    }

    const PRESETS = {
      particles: '晶莹粒子',
      fireworks: '绚烂烟花',
      slash: '光刃斩击',
      aura: '超赛气焰',
      glitch: '赛博故障',
    }
    const LEGACY_PRESETS = {
      flames: 'aura',
      rift: 'slash',
      electric: 'slash',
      supernova: 'fireworks',
      aurora: 'aura',
      cyber: 'glitch',
      ripple: 'fireworks',
      comic: 'slash',
    }
    const COLOR_THEMES = {
      classic: {
        name: '经典能量',
        icon: '⚡',
        stops: [
          { at: 0, color: '#9be779', halo: 'rgba(117, 213, 82, 0.36)' },
          { at: 10, color: '#b9ee72', halo: 'rgba(158, 225, 73, 0.42)' },
          { at: 20, color: '#ffd968', halo: 'rgba(255, 197, 54, 0.48)' },
          { at: 50, color: '#ff936b', halo: 'rgba(255, 113, 65, 0.55)' },
          { at: 100, color: '#c084fc', halo: 'rgba(192, 132, 252, 0.55)' },
          { at: 200, color: '#00f0ff', halo: 'rgba(0, 240, 255, 0.6)' },
          { at: 300, color: '#f43f5e', halo: 'rgba(244, 63, 94, 0.65)' },
        ],
      },
      cyberpunk: {
        name: '赛博霓虹',
        icon: '🌆',
        stops: [
          { at: 0, color: '#00f0ff', halo: 'rgba(0, 240, 255, 0.4)' },
          { at: 10, color: '#38bdf8', halo: 'rgba(56, 189, 248, 0.45)' },
          { at: 20, color: '#f43f5e', halo: 'rgba(244, 63, 94, 0.5)' },
          { at: 50, color: '#ff007f', halo: 'rgba(255, 0, 127, 0.6)' },
          { at: 100, color: '#a855f7', halo: 'rgba(168, 85, 247, 0.6)' },
          { at: 200, color: '#facc15', halo: 'rgba(250, 204, 21, 0.65)' },
        ],
      },
      sunset: {
        name: '暮光烈阳',
        icon: '🌅',
        stops: [
          { at: 0, color: '#fbbf24', halo: 'rgba(251, 191, 36, 0.4)' },
          { at: 10, color: '#f59e0b', halo: 'rgba(245, 158, 11, 0.45)' },
          { at: 20, color: '#f97316', halo: 'rgba(249, 115, 22, 0.5)' },
          { at: 50, color: '#ef4444', halo: 'rgba(239, 68, 68, 0.55)' },
          { at: 100, color: '#ec4899', halo: 'rgba(236, 72, 153, 0.6)' },
          { at: 200, color: '#ffd6a8', halo: 'rgba(255, 214, 168, 0.65)' },
        ],
      },
      matrix: {
        name: '极客矩阵',
        icon: '🟢',
        stops: [
          { at: 0, color: '#10b981', halo: 'rgba(16, 185, 129, 0.38)' },
          { at: 10, color: '#22c55e', halo: 'rgba(34, 197, 94, 0.44)' },
          { at: 20, color: '#4ade80', halo: 'rgba(74, 222, 128, 0.5)' },
          { at: 50, color: '#86efac', halo: 'rgba(134, 239, 172, 0.58)' },
          { at: 100, color: '#a7f3d0', halo: 'rgba(167, 243, 208, 0.65)' },
          { at: 200, color: '#ffffff', halo: 'rgba(255, 255, 255, 0.7)' },
        ],
      },
      frost: {
        name: '冰川极光',
        icon: '❄️',
        stops: [
          { at: 0, color: '#67e8f9', halo: 'rgba(103, 232, 249, 0.38)' },
          { at: 10, color: '#38bdf8', halo: 'rgba(56, 189, 248, 0.45)' },
          { at: 20, color: '#60a5fa', halo: 'rgba(96, 165, 250, 0.5)' },
          { at: 50, color: '#818cf8', halo: 'rgba(129, 140, 248, 0.58)' },
          { at: 100, color: '#c084fc', halo: 'rgba(192, 132, 252, 0.65)' },
          { at: 200, color: '#f8fafc', halo: 'rgba(248, 250, 252, 0.7)' },
        ],
      },
    }
    const SOUND_THEMES = {
      blip: '轻柔敲击',
      keyboard: '机械轴音',
      bubble: '治愈气泡',
      arcade: '复古街机',
      laser: '未来激光',
      melodic: '动态音阶',
    }
    const COMBO_MODES = {
      hybrid: '混合全开 (Token+工具)',
      tokens: '流式 Token 模式',
      tools: '经典工具模式 (Tool Calls)',
    }
    /** Keyframe names cycle through this many slots, so the sheet stays bounded. */
    const MOTION_RING = 8
    /** A one-call "combo" is not worth offering to keep. */
    const GHOST_MIN = 2

    /**
     * Format large combo counts with metric letter abbreviations (M, B)
     * so counters reaching into millions do not render unwieldy digit strings.
     */
    function formatComboNumber(score) {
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

    /** Combo Milestone achievements */
    const COMBO_MILESTONES = [
      { at: 1000000, title: '🌈 特斯拉彩虹极光 (TESLA RAINBOW)', desc: '百万神级连击！彩虹之路全面开启' },
      { at: 500, title: '🌌 奇点爆发 (SINGULARITY)', desc: '宇宙算力汇聚于此' },
      { at: 300, title: '⚡ 赛博通神 (CYBER GOD)', desc: '思维与电路完全同频' },
      { at: 200, title: '🔥 超限过载 (OVERDRIVE)', desc: '突破一切算力极壁' },
      { at: 100, title: '💥 算力燃烧 (FULL THROTTLE)', desc: '百连击百步穿杨' },
      { at: 50, title: '⚡ 极速心流 (HYPER FOCUS)', desc: '行云流水毫无滞碍' },
      { at: 20, title: '🚀 引擎全开 (IGNITION)', desc: '渐入佳境战意高涨' },
      { at: 10, title: '✨ 初露锋芒 (FIRST SPARK)', desc: '十步一杀节奏初现' },
    ]

    const CONFIG_DEFAULTS = {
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
    }


    // Only known, bounded presentation settings may come from local storage.
    const CUSTOM_RANGES = {
      tokensPerCombo: [1, 100], powerThreshold: [0, 1000], effectFrequency: [1, 20],
      shakeIntensity: [0, 12], timerMs: [1000, 60000], expireMs: [0, 600000],
      pinPromptMs: [0, 60000], scale: [0.5, 2], offsetX: [0, 240], offsetY: [0, 240],
      barHeight: [2, 16], particleCount: [0, 80], particleSize: [1, 12],
      particleSpread: [0.25, 2], effectDurationMs: [200, 2500],
      glow: [0, 2], soundVolume: [0, 1], soundFrom: [0, 1000],
    }
    const INTEGER_FIELDS = new Set([
      'particleCount', 'effectFrequency', 'powerThreshold', 'soundFrom',
      'tokensPerCombo', 'expireMs', 'pinPromptMs',
    ])
    function cleanAppearance(raw) {
      const out = {}
      if (!raw || typeof raw !== 'object') return out
      for (const [key, [min, max]] of Object.entries(CUSTOM_RANGES)) {
        if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])) continue
        const bounded = Math.max(min, Math.min(max, raw[key]))
        out[key] = INTEGER_FIELDS.has(key) ? Math.round(bounded) : bounded
      }
      for (const key of ['accentColor', 'numberColor']) {
        if (raw[key] === '' || (typeof raw[key] === 'string' && /^#[0-9a-f]{6}$/i.test(raw[key]))) out[key] = raw[key]
      }
      for (const key of ['showGain', 'showTimer', 'particles', 'showToolName', 'shake', 'sound', 'screenVignette', 'recapCard', 'showMilestones', 'showCrit', 'includeSubagents']) {
        if (typeof raw[key] === 'boolean') out[key] = raw[key]
      }
      if (['off', 'normal', 'strong'].includes(raw.animation)) out.animation = raw.animation
      if (Object.hasOwn(PLACEMENT, raw.position)) out.position = raw.position
      if (Object.hasOwn(SOUND_THEMES, raw.soundTheme)) out.soundTheme = raw.soundTheme
      if (Object.hasOwn(COMBO_MODES, raw.comboMode)) out.comboMode = raw.comboMode
      if (Object.hasOwn(COLOR_THEMES, raw.colorTheme)) out.colorTheme = raw.colorTheme
      if (Object.hasOwn(PRESETS, raw.preset)) out.preset = raw.preset
      else if (Object.hasOwn(LEGACY_PRESETS, raw.preset)) out.preset = LEGACY_PRESETS[raw.preset]
      return out
    }

    // The gear panel's quick tune is per browser, while the Plugins page writes
    // the profile. When the page saves a key it drops that key's local override,
    // so the saved value takes over instead of hiding behind a stale quick tune.
    const overrideListeners = new Set()
    const previewTriggerListeners = new Set()

    function triggerGlobalPreview(options = {}) {
      for (const listener of previewTriggerListeners) {
        try {
          listener(options)
        } catch {
          // ignore preview dispatch failure
        }
      }
    }

    /** The local quick-tune overrides, cleaned on the way in. */
    function readAppearance() {
      try {
        const appearance = cleanAppearance(JSON.parse(storageGet(CUSTOM_STORAGE_KEY)))
        const legacyPreset = storageGet(PRESET_STORAGE_KEY)
        if (appearance.preset === undefined && Object.hasOwn(PRESETS, legacyPreset)) appearance.preset = legacyPreset
        return appearance
      } catch {
        return {}
      }
    }

    /** Drop saved keys from the local overrides and wake every mounted HUD. */
    function clearAppearanceKeys(keys) {
      const stored = readAppearance()
      let changed = false
      for (const key of keys) {
        if (Object.hasOwn(stored, key)) {
          delete stored[key]
          changed = true
        }
      }
      if (!changed) return
      if (keys.includes('preset')) storageRemove(PRESET_STORAGE_KEY)
      if (Object.keys(stored).length > 0) storageSet(CUSTOM_STORAGE_KEY, JSON.stringify(stored))
      else storageRemove(CUSTOM_STORAGE_KEY)
      for (const listener of overrideListeners) listener()
    }

    // ---------------------------------------------------------------------
    // The settings mirror owns accepted values when it serves the row.
    // ---------------------------------------------------------------------
    let configValue = CONFIG_DEFAULTS
    let formReady = false
    let formLoading = false
    let fetchStarted = false
    let configGeneration = 0
    const configListeners = new Set()

    function readConfig() {
      if (formReady || formLoading || fetchStarted) return
      fetchStarted = true
      const generation = configGeneration
      fetch(CONFIG_URL, { headers: { accept: 'application/json' } })
        .then((response) => (response.ok ? response.json() : null))
        .then((payload) => {
          if (generation !== configGeneration || formReady || !payload?.config) return
          publishConfig(payload.config)
        })
        .catch(() => {})
    }

    function publishConfig(raw) {
      configValue = pageConfig(raw)
      for (const listener of configListeners) listener()
    }

    function resetConfigCacheForTests() {
      configGeneration += 1
      fetchStarted = false
      formReady = false
      formLoading = false
      configValue = CONFIG_DEFAULTS
    }

    function subscribeConfig(listener) {
      configListeners.add(listener)
      readConfig()
      return () => configListeners.delete(listener)
    }

    const readConfigValue = () => configValue

    // ---------------------------------------------------------------------
    // Pin storage: the kept streak is remembered per session, and degrades to
    // process memory when the page has no usable `localStorage`.
    // ---------------------------------------------------------------------
    const memoryStorage = new Map()

    /** Usable storage means the full trio exists; a partial stub is ignored. */
    function webStorage() {
      try {
        if (typeof localStorage === 'undefined' || localStorage === null) return null
        return typeof localStorage.getItem === 'function' && typeof localStorage.setItem === 'function'
          ? localStorage
          : null
      } catch {
        // Partitioned or disabled storage can throw on mere access.
        return null
      }
    }

    function storageGet(key) {
      const store = webStorage()
      if (store !== null) {
        try {
          const value = store.getItem(key)
          if (value !== null) return value
        } catch {
          // Fall through to process memory.
        }
      }
      return memoryStorage.has(key) ? memoryStorage.get(key) : null
    }

    function storageSet(key, value) {
      memoryStorage.set(key, value)
      const store = webStorage()
      if (store === null) return
      try {
        store.setItem(key, value)
      } catch {
        // A refused write must never break a tool call.
      }
    }

    function storageRemove(key) {
      memoryStorage.delete(key)
      const store = webStorage()
      if (store === null) return
      try {
        store.removeItem(key)
      } catch {
        // Ignore: the in-memory copy is already gone.
      }
    }

    const IDLE_PIN = { sessionId: undefined, active: false, base: 0 }

    /**
     * Read one session's kept streak, reconciling it with the Host's current run.
     *
     * The record holds the streak as of the last paint plus the Host score it
     * was painted at. If the Host now reports a *lower* score, a run ended while
     * this page was away, so that finished run is folded into the streak first —
     * otherwise a reload would either lose it or count the current run twice.
     *
     * @param sessionId - the conversation the record belongs to.
     * @param score - the Host's score for that conversation right now.
     * @returns the kept streak, or the idle pin.
     */
    function loadPin(sessionId, score) {
      if (typeof sessionId !== 'string' || sessionId === '') return IDLE_PIN
      const raw = storageGet(PIN_STORAGE_PREFIX + sessionId)
      if (raw === null) return IDLE_PIN
      try {
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object' || parsed.active !== true) return IDLE_PIN
        const base = Number(parsed.base)
        const lastScore = Number(parsed.score)
        let kept = Number.isFinite(base) && base > 0 ? Math.floor(base) : 0
        if (Number.isFinite(lastScore) && lastScore > score) kept += Math.floor(lastScore)
        return { sessionId, active: true, base: kept }
      } catch {
        return IDLE_PIN
      }
    }

    /** Persist (or drop) one session's pin. An idle pin leaves no trace. */
    function savePin(sessionId, pin, score) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      if (pin.active !== true) {
        storageRemove(PIN_STORAGE_PREFIX + sessionId)
        return
      }
      const at = Number.isFinite(score) && score > 0 ? Math.floor(score) : 0
      storageSet(PIN_STORAGE_PREFIX + sessionId, JSON.stringify({ active: true, base: pin.base, score: at }))
    }

    // ---------------------------------------------------------------------
    // Sound: a soft percussive hit, never an audio asset. Browsers start an
    // AudioContext suspended, so it is created lazily and resumed on the first
    // gesture (the very typing that starts a turn is one).
    // ---------------------------------------------------------------------
    let audioEngine = null
    let gestureHooked = false
    let cleanupGesture = null
    let lastSoundAt = -Infinity

    function audioContext() {
      const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext
      if (typeof Ctor !== 'function') return null
      if (audioEngine === null) {
        try {
          audioEngine = new Ctor()
        } catch {
          return null
        }
      }
      return audioEngine
    }

    /** Resume the shared context from inside a user gesture, once. */
    function unlockOnGesture() {
      if (gestureHooked) return
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
      gestureHooked = true
      const unlock = () => {
        const context = audioContext()
        if (context !== null && context.state === 'suspended' && typeof context.resume === 'function') {
          try {
            Promise.resolve(context.resume()).catch(() => {})
          } catch {
            // A refused resume only means silence.
          }
        }
        document.removeEventListener('pointerdown', unlock)
        document.removeEventListener('keydown', unlock)
        cleanupGesture = null
        gestureHooked = false
      }
      document.addEventListener('pointerdown', unlock)
      document.addEventListener('keydown', unlock)
      cleanupGesture = () => {
        document.removeEventListener('pointerdown', unlock)
        document.removeEventListener('keydown', unlock)
        cleanupGesture = null
        gestureHooked = false
      }
    }

    /**
     * Synthesize combo audio hits. Supports multiple distinct aesthetic themes:
     *   - `blip`: soft musical falling sine blip (default)
     *   - `keyboard`: rich mechanical keyboard switch (thock body + crisp click transient)
     *   - `bubble`: satisfying bouncy liquid pop (upward chirp)
     *   - `arcade`: 8-bit retro arcade two-step fifth chord
     *   - `laser`: sci-fi energy laser blast
     *   - `melodic`: dynamic pentatonic scale rising with the combo streak
     */
    function playBlip(shown, tier, volume, preview = false, theme = 'blip') {
      if (!(volume > 0)) return
      try {
        const context = audioContext()
        if (context === null || typeof context.createOscillator !== 'function') return
        if (context.state === 'suspended') {
          unlockOnGesture()
          if (typeof context.resume === 'function') Promise.resolve(context.resume()).catch(() => {})
          // Never queue stale sounds for playback when the user later unlocks audio.
          if (!preview) return
        }
        const now = context.currentTime
        // Parallel tool settlements should sound like one hit, not a loud chord.
        if (!preview && now - lastSoundAt < 0.035) return
        lastSoundAt = now

        const schedule = (osc, gain, startTime, stopTime) => {
          osc.connect(gain)
          gain.connect(context.destination)
          osc.onended = () => {
            try {
              osc.disconnect()
              gain.disconnect()
            } catch {}
          }
          osc.start(startTime)
          osc.stop(stopTime)
        }

        const tierPitch = { calm: 330, warm: 392, hot: 440, blaze: 523.25, rainbow: 659.25 }[tier] ?? 330

        if (theme === 'keyboard') {
          // Mechanical switch: sharp tactile click + solid bottom-out thock + micro-clack
          // 1. High tactile click transient (snap)
          const oscClick = context.createOscillator()
          const gainClick = context.createGain()
          oscClick.type = 'triangle'
          const clickFreq = 3400 + (tier === 'rainbow' ? 800 : tier === 'blaze' ? 600 : tier === 'hot' ? 400 : tier === 'warm' ? 200 : 0)
          oscClick.frequency.setValueAtTime(clickFreq, now)
          oscClick.frequency.exponentialRampToValueAtTime(1200, now + 0.015)
          gainClick.gain.setValueAtTime(0.0001, now)
          gainClick.gain.exponentialRampToValueAtTime(Math.max(volume * 0.28, 0.0002), now + 0.001)
          gainClick.gain.exponentialRampToValueAtTime(0.0001, now + 0.018)
          schedule(oscClick, gainClick, now, now + 0.02)

          // 2. Solid bottom-out chassis Thock
          const oscThock = context.createOscillator()
          const gainThock = context.createGain()
          oscThock.type = 'sine'
          const baseThock = { calm: 240, warm: 270, hot: 310, blaze: 360, rainbow: 420 }[tier] ?? 240
          oscThock.frequency.setValueAtTime(baseThock, now)
          oscThock.frequency.exponentialRampToValueAtTime(baseThock * 0.55, now + 0.038)
          gainThock.gain.setValueAtTime(0.0001, now)
          gainThock.gain.exponentialRampToValueAtTime(Math.max(volume * 0.35, 0.0002), now + 0.002)
          gainThock.gain.exponentialRampToValueAtTime(0.0001, now + 0.045)
          schedule(oscThock, gainThock, now, now + 0.05)

          // 3. Subtle micro upstroke tick
          const oscTick = context.createOscillator()
          const gainTick = context.createGain()
          oscTick.type = 'triangle'
          oscTick.frequency.setValueAtTime(2200, now + 0.018)
          gainTick.gain.setValueAtTime(0.0001, now + 0.018)
          gainTick.gain.exponentialRampToValueAtTime(Math.max(volume * 0.08, 0.0002), now + 0.02)
          gainTick.gain.exponentialRampToValueAtTime(0.0001, now + 0.032)
          schedule(oscTick, gainTick, now + 0.018, now + 0.035)
          return
        }

        if (theme === 'bubble') {
          // Juicy liquid pop: upward bloop chirp + high harmonic surface ring
          const baseFreq = 340 + (((shown || 1) - 1) % 7) * 55
          // 1. Upward bubbly chirp
          const osc = context.createOscillator()
          const amp = context.createGain()
          osc.type = 'sine'
          osc.frequency.setValueAtTime(baseFreq, now)
          osc.frequency.exponentialRampToValueAtTime(baseFreq * 2.8, now + 0.032)
          amp.gain.setValueAtTime(0.0001, now)
          amp.gain.exponentialRampToValueAtTime(Math.max(volume * 0.32, 0.0002), now + 0.003)
          amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.052)
          schedule(osc, amp, now, now + 0.055)

          // 2. High liquid surface tension ping (harmonic ring)
          const oscPing = context.createOscillator()
          const ampPing = context.createGain()
          oscPing.type = 'sine'
          const pingFreq = baseFreq * 2.2
          oscPing.frequency.setValueAtTime(pingFreq, now + 0.012)
          oscPing.frequency.exponentialRampToValueAtTime(pingFreq * 0.85, now + 0.045)
          ampPing.gain.setValueAtTime(0.0001, now + 0.012)
          ampPing.gain.exponentialRampToValueAtTime(Math.max(volume * 0.16, 0.0002), now + 0.016)
          ampPing.gain.exponentialRampToValueAtTime(0.0001, now + 0.05)
          schedule(oscPing, ampPing, now + 0.012, now + 0.055)
          return
        }

        if (theme === 'arcade') {
          // 8-bit retro arcade combo hit: crisp two-step fifth arpeggio
          const osc = context.createOscillator()
          const amp = context.createGain()
          const freq = { calm: 440, warm: 554.37, hot: 659.25, blaze: 880 }[tier] ?? 440
          osc.type = 'square'
          osc.frequency.setValueAtTime(freq, now)
          osc.frequency.setValueAtTime(freq * 1.5, now + 0.024)
          if (tier === 'hot' || tier === 'blaze') {
            osc.frequency.setValueAtTime(freq * 2.0, now + 0.048)
          }
          amp.gain.setValueAtTime(0.0001, now)
          amp.gain.exponentialRampToValueAtTime(Math.max(volume * 0.16, 0.0002), now + 0.002)
          amp.gain.exponentialRampToValueAtTime(0.0001, now + (tier === 'hot' || tier === 'blaze' ? 0.08 : 0.065))
          schedule(osc, amp, now, now + 0.085)
          return
        }

        if (theme === 'laser') {
          // Sci-fi plasma blaster: aggressive high-velocity beam zap + sub punch
          const startFreq = 2600 + (((shown || 1) - 1) % 5) * 180
          // 1. High energy sawtooth zap
          const oscBeam = context.createOscillator()
          const ampBeam = context.createGain()
          oscBeam.type = 'sawtooth'
          oscBeam.frequency.setValueAtTime(startFreq, now)
          oscBeam.frequency.exponentialRampToValueAtTime(260, now + 0.045)
          ampBeam.gain.setValueAtTime(0.0001, now)
          ampBeam.gain.exponentialRampToValueAtTime(Math.max(volume * 0.22, 0.0002), now + 0.001)
          ampBeam.gain.exponentialRampToValueAtTime(0.0001, now + 0.058)
          schedule(oscBeam, ampBeam, now, now + 0.065)

          // 2. Punchy low-end sub impact
          const oscSub = context.createOscillator()
          const ampSub = context.createGain()
          oscSub.type = 'sine'
          oscSub.frequency.setValueAtTime(200, now)
          oscSub.frequency.exponentialRampToValueAtTime(60, now + 0.035)
          ampSub.gain.setValueAtTime(0.0001, now)
          ampSub.gain.exponentialRampToValueAtTime(Math.max(volume * 0.18, 0.0002), now + 0.002)
          ampSub.gain.exponentialRampToValueAtTime(0.0001, now + 0.04)
          schedule(oscSub, ampSub, now, now + 0.045)
          return
        }

        if (theme === 'melodic') {
          // Crystal music box / Kalimba: clear fundamental chime + 2.76x bell harmonic
          const PENTATONIC = [
            523.25, // C5
            587.33, // D5
            659.25, // E5
            783.99, // G5
            880.00, // A5
            1046.50, // C6
            1174.66, // D6
            1318.51, // E6
            1567.98, // G6
            1760.00, // A6
          ]
          const noteIndex = Math.max(0, ((shown || 1) - 1)) % PENTATONIC.length
          const noteFreq = PENTATONIC[noteIndex]

          // 1. Crystal fundamental bell tone
          const osc1 = context.createOscillator()
          const amp1 = context.createGain()
          osc1.type = 'sine'
          osc1.frequency.setValueAtTime(noteFreq, now)
          osc1.frequency.exponentialRampToValueAtTime(noteFreq * 0.995, now + 0.09)
          amp1.gain.setValueAtTime(0.0001, now)
          amp1.gain.exponentialRampToValueAtTime(Math.max(volume * 0.28, 0.0002), now + 0.002)
          amp1.gain.exponentialRampToValueAtTime(0.0001, now + 0.095)
          schedule(osc1, amp1, now, now + 0.1)

          // 2. Sparkling crystalline chime overtone (2.76x physical idiophone bar ratio)
          const osc2 = context.createOscillator()
          const amp2 = context.createGain()
          osc2.type = 'sine'
          osc2.frequency.setValueAtTime(noteFreq * 2.76, now)
          osc2.frequency.exponentialRampToValueAtTime(noteFreq * 2.74, now + 0.05)
          amp2.gain.setValueAtTime(0.0001, now)
          amp2.gain.exponentialRampToValueAtTime(Math.max(volume * 0.12, 0.0002), now + 0.001)
          amp2.gain.exponentialRampToValueAtTime(0.0001, now + 0.055)
          schedule(osc2, amp2, now, now + 0.06)
          return
        }

        // Default: 'blip' (soft downward musical hit)
        const oscillator = context.createOscillator()
        const amp = context.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.setValueAtTime(tierPitch, now)
        oscillator.frequency.exponentialRampToValueAtTime(tierPitch * 0.65, now + 0.055)
        amp.gain.setValueAtTime(0.0001, now)
        amp.gain.exponentialRampToValueAtTime(Math.max(volume * 0.24, 0.0002), now + 0.003)
        amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.065)
        schedule(oscillator, amp, now, now + 0.075)
      } catch {
        // Sound must never interrupt combo rendering.
      }
    }

    // ---------------------------------------------------------------------
    // Combo value + the session it belongs to.
    // ---------------------------------------------------------------------
    const NO_SUBSCRIBE = () => () => {}
    const NO_SNAPSHOT = () => undefined
    const EMPTY_COMBO = { combo: 0, tool: '' }

    /**
     * Estimate streaming token count in an Assistant chunk.
     * CJK characters count as 1 token each; non-CJK whitespace words count as tokens.
     * Non-empty content always yields at least 1 token.
     */
    function countChunkTokens(chunk) {
      if (!chunk || typeof chunk !== 'object') return 0
      const str = typeof chunk.text === 'string'
        ? chunk.text
        : typeof chunk.argumentsDelta === 'string'
          ? chunk.argumentsDelta
          : ''
      if (!str) return 0
      const cjk = (str.match(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g) || []).length
      const nonCjk = str.replace(/[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g, ' ')
      const words = (nonCjk.match(/\S+/g) || []).length
      return Math.max(1, cjk + words)
    }

    /**
     * Subscribe to the active conversation's combo value from the root overlay.
     *
     * In addition to reading the Host's durable projection face (`dshCombo`),
     * it actively listens to live Assistant streaming events (`assistant/live-chunk`)
     * on the Session's `eventSource` to compute real-time streaming token combos.
     */
    function useCombo(sessions, uiSession, config) {
      const source = uiSession?.adapter?.current
      const binding = useSyncExternalStore(
        source ? source.subscribe : NO_SUBSCRIBE,
        source ? source.getSnapshot : NO_SNAPSHOT,
        source ? source.getSnapshot : NO_SNAPSHOT,
      )
      const sessionId = binding?.key
      // Borrow the active Session's documented face. `uiSession` publishes the
      // active binding; Session Controller owns the projection observable.
      // Include the binding in the memo key so a same-id Session generation
      // replacement still resolves a fresh face.
      const sessionBinding = useMemo(() => {
        if (sessionId === undefined || typeof sessions?.binding !== 'function') return undefined
        try {
          return sessions.binding(sessionId)
        } catch {
          return undefined
        }
      }, [sessions, sessionId, binding])

      const face = useMemo(() => sessionBinding?.session?.projections?.faceOf?.(PROJECTION_KEY), [sessionBinding])
      const value = useSyncExternalStore(
        face ? face.subscribe : NO_SUBSCRIBE,
        face ? face.getSnapshot : NO_SNAPSHOT,
        face ? face.getSnapshot : NO_SNAPSHOT,
      )
      const view = typeof value?.combo === 'number' ? value : EMPTY_COMBO
      const viewRef = useRef(view)
      viewRef.current = view
      const staleView = useRef(null)
      const eventSource = sessionBinding?.eventSource || sessionBinding?.session?.eventSource
      const listSource = useMemo(() => {
        const list = sessions?.list
        return list && typeof list.subscribe === 'function' && typeof list.getSnapshot === 'function'
          ? { subscribe: (listener) => list.subscribe(listener), getSnapshot: () => list.getSnapshot() }
          : { subscribe: NO_SUBSCRIBE, getSnapshot: NO_SNAPSHOT }
      }, [sessions?.list])
      const listSnapshot = useSyncExternalStore(listSource.subscribe, listSource.getSnapshot, listSource.getSnapshot)
      // The list is immutable between publications, while stream hits can
      // rerender many times per publication. Index it once, not once per child
      // on every hit. Keep the first row, matching Array.find semantics.
      const catalogIndexRef = useRef({ catalog: undefined, index: new Map() })
      const childRows = useMemo(() => Object.entries(listSnapshot?.byId || {})
        .filter(([id, entry]) => id !== sessionId && entry?.parentId === sessionId), [listSnapshot?.byId, sessionId])
      const catalogEntry = (id, snapshot) => {
        const rows = snapshot?.projectionsBySession?.[sessionId]?.values?.subagentCatalog
        if (!Array.isArray(rows)) return undefined
        if (rows !== catalogIndexRef.current.catalog) {
          const index = new Map()
          for (const item of rows) {
            const key = item?.id
            if (!index.has(key)) index.set(key, item)
          }
          catalogIndexRef.current = { catalog: rows, index }
        }
        return catalogIndexRef.current.index.get(id)
      }
      const childEpochs = useRef(new Map())
      if (!childEpochs.current.has(sessionId)) childEpochs.current.set(sessionId, { blocked: new Set(), allowed: new Set(), resumedAt: new Map(), cutoff: 0 })
      const childEpoch = { current: childEpochs.current.get(sessionId) }
      const childAwaitingCatalog = (id, snapshot) => {
        if (childEpoch.current.cutoff <= 0 || childEpoch.current.allowed.has(id)) return false
        return catalogEntry(id, snapshot) === undefined
      }
      const staleChildInSnapshot = (id, snapshot) => {
        if (childEpoch.current.allowed.has(id)) return false
        const createdAt = catalogEntry(id, snapshot)?.createdAt
        if (childEpoch.current.cutoff > 0 && typeof createdAt === 'number' && createdAt > 0) {
          // Catalog creation time is immutable; activity time can advance after
          // the parent has already moved on to a later turn.
          if (createdAt < childEpoch.current.cutoff) return true
          if (createdAt > childEpoch.current.cutoff) return false
        }
        const entry = snapshot?.byId?.[id]
        const projection = snapshot?.projectionsBySession?.[id]?.values?.[PROJECTION_KEY] ?? entry?.projectionValues?.[PROJECTION_KEY]
        const changedAt = projection?.changedAt
        return childEpoch.current.cutoff > 0 && typeof changedAt === 'number' && changedAt > 0 && changedAt <= childEpoch.current.cutoff
      }
      const viewSession = useRef(sessionId)
      if (viewSession.current !== sessionId) {
        viewSession.current = sessionId
        staleView.current = null
      }

      const [streamState, setStreamState] = useState(() => ({
        sessionId,
        combo: 0,
        tool: '',
        changedAt: 0,
        completed: [],
      }))

      const streamRef = useRef({
        sessionId,
        combo: 0,
        tool: '',
        changedAt: 0,
        remainder: 0,
        completed: [],
        nextCompletion: 0,
      })

      const excludedTools = useMemo(() => {
        const list = Array.isArray(config?.excludeTools) ? config.excludeTools : []
        return new Set(list.map((t) => String(t).toLowerCase()))
      }, [config?.excludeTools])

      const tokensPerCombo = Math.max(1, Math.round(config?.tokensPerCombo || 1))
      const comboMode = config?.comboMode || 'hybrid'
      const includeSubagents = config?.includeSubagents !== false

      const optionsRef = useRef({
        tokensPerCombo,
        excludedTools,
        expireMs: config?.expireMs,
        comboMode,
        includeSubagents,
      })
      optionsRef.current = {
        tokensPerCombo,
        excludedTools,
        expireMs: config?.expireMs,
        comboMode,
        includeSubagents,
      }

      useEffect(() => {
        const isNewSession = streamRef.current.sessionId !== sessionId
        if (isNewSession) {
          streamRef.current = {
            sessionId,
            combo: 0,
            tool: '',
            changedAt: 0,
            remainder: 0,
            pending: 0,
            completed: [],
            nextCompletion: 0,
          }
          setStreamState({ sessionId, combo: 0, tool: '', changedAt: 0, completed: [] })
        } else {
          streamRef.current.sessionId = sessionId
        }

        if (!eventSource || typeof eventSource.subscribe !== 'function') {
          return undefined
        }

        let paceTimer = null
        const activeChildren = new Map()
        let lastCatalog
        let lastSummaries

        const flush = () => {
          const curr = streamRef.current
          if (curr.sessionId === sessionId) {
            const { combo, tool, changedAt, completed } = curr
            setStreamState((previous) => previous.sessionId === sessionId && previous.combo === combo &&
              previous.tool === tool && previous.changedAt === changedAt && previous.completed === completed
              ? previous : { sessionId, combo, tool, changedAt, completed })
          }
        }

        const stepPace = () => {
          paceTimer = null
          const curr = streamRef.current
          if (curr.sessionId !== sessionId) return
          if (curr.pending > 0) {
            const step = curr.pending > 24 ? Math.ceil(curr.pending / 8) : curr.pending > 12 ? 2 : 1
            curr.pending -= step
            curr.combo += step
            flush()
            // Keep one cooldown even after a one-token delta, so the next
            // packet can join the queue without restarting a render per token.
            paceTimer = setTimeout(stepPace, 40)
          }
        }

        const notify = (added) => {
          const isNodeTest = typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function'
          if (isNodeTest) {
            // Synchronous test environment
            const curr = streamRef.current
            curr.combo += added
            flush()
          } else {
            // Browser environment: continuous paced streaming combo!
            const curr = streamRef.current
            curr.pending = (curr.pending || 0) + added
            if (paceTimer === null) {
              stepPace()
            }
          }
        }

        const trackChild = (childId, label, explicit = false) => {
          if (explicit) {
            childEpoch.current.blocked.delete(childId)
            childEpoch.current.allowed.add(childId)
          }
          if (!childId || childId === sessionId || activeChildren.has(childId) || childEpoch.current.blocked.has(childId)) return
          const snapshot = sessions?.list?.getSnapshot?.()
          if (!explicit && staleChildInSnapshot(childId, snapshot)) childEpoch.current.blocked.add(childId)
          if (!explicit && (childEpoch.current.blocked.has(childId) || childAwaitingCatalog(childId, snapshot))) return
          const opts = optionsRef.current
          if (opts.includeSubagents === false) return

          let disposed = false
          let childUnsub = null
          let retainRef = null

          const attachSource = (src) => {
            if (disposed || !src || typeof src.subscribe !== 'function' || childUnsub !== null) return
            childUnsub = src.subscribe(() => {
              if (disposed) return
              const snap = typeof src.getSnapshot === 'function' ? src.getSnapshot() : null
              const change = snap?.change
              if (change?.kind === 'append' && Array.isArray(change.entries)) {
                for (const entry of change.entries) {
                  handleEntry(entry, { id: childId, label })
                }
              }
            })
          }

          const existingBinding = typeof sessions?.binding === 'function' ? sessions.binding(childId) : null
          const existingSource = existingBinding?.eventSource || existingBinding?.session?.eventSource
          if (existingSource) {
            attachSource(existingSource)
          }

          if (typeof sessions?.retain === 'function') {
            try {
              retainRef = sessions.retain(childId, { source: 'dsh-combo' })
              if (retainRef?.ready && typeof retainRef.ready.then === 'function') {
                retainRef.ready.then((b) => {
                  if (disposed) {
                    if (retainRef && typeof retainRef.release === 'function') {
                      try { retainRef.release() } catch {}
                      retainRef = null
                    }
                    return
                  }
                  const s = b?.eventSource || b?.session?.eventSource || (typeof sessions?.binding === 'function' ? sessions.binding(childId)?.eventSource : null)
                  if (s) attachSource(s)
                }).catch(() => {})
              }
            } catch {}
          }

          activeChildren.set(childId, {
            dispose: () => {
              disposed = true
              if (typeof childUnsub === 'function') {
                try { childUnsub() } catch {}
                childUnsub = null
              }
              if (retainRef && typeof retainRef.release === 'function') {
                try { retainRef.release() } catch {}
                retainRef = null
              }
            },
          })
        }

        const scanChildren = () => {
          const opts = optionsRef.current
          if (opts.includeSubagents === false) return
          if (!sessions?.list || typeof sessions.list.getSnapshot !== 'function') return
          const snap = sessions.list.getSnapshot()
          for (const [id, child] of activeChildren) {
            if (childEpoch.current.blocked.has(id) || staleChildInSnapshot(id, snap)) {
              childEpoch.current.blocked.add(id)
              child.dispose()
              activeChildren.delete(id)
            }
          }
          const byId = snap?.byId || {}
          const catalog = snap?.projectionsBySession?.[sessionId]?.values?.subagentCatalog
          if (Array.isArray(catalog)) {
            if (catalog === lastCatalog) return
            lastCatalog = catalog
            for (const item of catalog) {
              if (item?.id && item.id !== sessionId && item.mode !== 'external') {
                trackChild(item.id, item.label)
              }
            }
            return
          }
          if (byId === lastSummaries) return
          lastSummaries = byId
          for (const [id, entry] of Object.entries(byId)) {
            if (entry?.parentId === sessionId && id !== sessionId) {
              trackChild(id, entry.title || entry.displayTitle || entry.label)
            }
          }
        }

        const handleEntry = (entry, childContext = null) => {
          if (!entry || typeof entry !== 'object') return
          const event = entry.event
          if (!event || typeof event !== 'object' || event.ignorable === true) return
          if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') return
          const ref = streamRef.current
          if (ref.sessionId !== sessionId) return
          const opts = optionsRef.current

          const isChild = childContext !== null
          if (isChild && opts.includeSubagents === false) return

          // Child turn boundaries do not reset the parent's combo
          if (isChild && (event.type === 'turn/start' || event.type === 'turn/end')) {
            return
          }

          const prefix = isChild ? (childContext.label || '子智能体') : null

          if (event.type === 'assistant/live-chunk') {
            if (opts.comboMode === 'tools') return
            const data = event.data
            const chunk = data?.chunk
            if (!chunk) return
            const tokens = countChunkTokens(chunk)
            if (tokens > 0) {
              let label = '输出'
              if (chunk.type === 'reasoning-delta') {
                label = '思考'
              } else if (chunk.type === 'tool-call-delta') {
                label = (typeof chunk.name === 'string' && chunk.name) ? chunk.name : '工具'
              }
              const at = typeof event.time === 'number' ? event.time : Date.now()
              if (opts.expireMs > 0 && ref.combo > 0 && at - ref.changedAt > opts.expireMs) {
                ref.combo = 0
                ref.remainder = 0
                ref.pending = 0
              }
              ref.remainder += tokens
              const added = Math.floor(ref.remainder / opts.tokensPerCombo)
              ref.remainder = ref.remainder % opts.tokensPerCombo
              if (added > 0) {
                ref.tool = prefix ? `${prefix}: ${label}` : label
                ref.changedAt = at
                notify(added)
              }
            }
          } else if (event.type === 'tool/call') {
            if (event.data?.name === 'send_message' && typeof event.data.arguments === 'string') {
              try {
                const target = JSON.parse(event.data.arguments)?.agent
                const catalog = sessions?.list?.getSnapshot?.()?.projectionsBySession?.[sessionId]?.values?.subagentCatalog
                const child = Array.isArray(catalog) && typeof target === 'string'
                  ? catalog.find((item) => item?.mode === 'continuable' && (item.id === target || item.name === target))
                  : undefined
                if (child) {
                  childEpoch.current.resumedAt.set(child.id, typeof event.time === 'number' ? event.time : Date.now())
                  trackChild(child.id, child.label, true)
                }
              } catch { /* Invalid or incomplete tool arguments do not identify a child. */ }
            }
            if (opts.comboMode === 'tokens') return
            const name = typeof event.data?.name === 'string' ? event.data.name : ''
            if (!opts.excludedTools.has(name.toLowerCase())) {
              const at = typeof event.time === 'number' ? event.time : Date.now()
              if (opts.expireMs > 0 && ref.combo > 0 && at - ref.changedAt > opts.expireMs) {
                ref.combo = 0
                ref.remainder = 0
                ref.pending = 0
              }
              ref.combo += 1
              const toolName = name || '工具'
              ref.tool = prefix ? `${prefix}: ${toolName}` : toolName
              ref.changedAt = at
              flush()
            }
          } else if (event.type === 'turn/start' || event.type === 'turn/end') {
            childEpoch.current.allowed.clear()
            childEpoch.current.resumedAt.clear()
            if (typeof event.time === 'number' && Number.isFinite(event.time) && event.time > 0) {
              childEpoch.current.cutoff = Math.max(childEpoch.current.cutoff, event.time)
            }
            if (viewRef.current.combo > 0) {
              staleView.current = { sessionId, combo: viewRef.current.combo, changedAt: viewRef.current.changedAt }
            }
            const finished = ref.combo + (ref.pending || 0)
            if (finished > 0) {
              ref.completed = [...ref.completed, { id: ++ref.nextCompletion, score: finished, tool: ref.tool }]
            }
            const list = sessions?.list?.getSnapshot?.()
            for (const id of activeChildren.keys()) childEpoch.current.blocked.add(id)
            for (const [id, item] of Object.entries(list?.byId || {})) {
              if (item?.parentId === sessionId) childEpoch.current.blocked.add(id)
            }
            const catalog = list?.projectionsBySession?.[sessionId]?.values?.subagentCatalog
            if (Array.isArray(catalog)) for (const item of catalog) if (item?.id) childEpoch.current.blocked.add(item.id)
            ref.combo = 0
            ref.tool = ''
            ref.remainder = 0
            ref.pending = 0
            if (paceTimer !== null) {
              clearTimeout(paceTimer)
              paceTimer = null
            }
            for (const sub of activeChildren.values()) {
              sub.dispose()
            }
            activeChildren.clear()
            lastCatalog = undefined
            lastSummaries = undefined
            ref.changedAt = typeof event.time === 'number' ? event.time : Date.now()
            flush()
            if (event.type === 'turn/start') scanChildren()
          } else if (event.type === 'subagent/catalog') {
            const childId = event.data?.childId
            const label = event.data?.label
            if (childId && childId !== sessionId) {
              trackChild(childId, label, true)
            }
          }
        }

        const unsubscribe = eventSource.subscribe(() => {
          const snapshot = typeof eventSource.getSnapshot === 'function' ? eventSource.getSnapshot() : null
          const change = snapshot?.change
          if (change?.kind === 'append' && Array.isArray(change.entries)) {
            for (const entry of change.entries) {
              handleEntry(entry)
            }
          }
        })

        if (includeSubagents) scanChildren()
        let unsubList = null
        if (includeSubagents && sessions?.list && typeof sessions.list.subscribe === 'function') {
          unsubList = sessions.list.subscribe(scanChildren)
        }

        return () => {
          if (paceTimer !== null) {
            clearTimeout(paceTimer)
            paceTimer = null
          }
          if (typeof unsubscribe === 'function') {
            unsubscribe()
          }
          if (typeof unsubList === 'function') {
            unsubList()
          }
          for (const sub of activeChildren.values()) {
            sub.dispose()
          }
          activeChildren.clear()
        }
      }, [eventSource, sessionId, includeSubagents])

      let childProjectionsCombo = 0
      if (includeSubagents && listSnapshot) {
        const snap = listSnapshot
        const projections = snap?.projectionsBySession || {}
        for (const [id, entry] of childRows) {
          if (!childEpoch.current.blocked.has(id) && staleChildInSnapshot(id, snap)) childEpoch.current.blocked.add(id)
          if (!childEpoch.current.blocked.has(id) && !childAwaitingCatalog(id, snap)) {
            const childDsh = projections[id]?.values?.[PROJECTION_KEY] ?? entry.projectionValues?.[PROJECTION_KEY]
            const resumedAt = childEpoch.current.resumedAt.get(id)
            const freshAfterResume = resumedAt === undefined || (typeof childDsh?.changedAt === 'number' && childDsh.changedAt > resumedAt)
            if (freshAfterResume && typeof childDsh?.combo === 'number' && childDsh.combo > 0) {
              childProjectionsCombo += childDsh.combo
            }
          }
        }
      }
      const stale = staleView.current
      const suppressView = stale !== null && stale.sessionId === sessionId && stale.combo === view.combo && stale.changedAt === view.changedAt
      if (stale && !suppressView) staleView.current = null
      const effectiveViewCombo = (suppressView ? 0 : view.combo) + childProjectionsCombo

      const hasStream = streamState.sessionId === sessionId && streamState.combo > 0
      let score = effectiveViewCombo
      if (comboMode === 'tokens') {
        score = hasStream ? streamState.combo : 0
      } else {
        score = hasStream ? Math.max(streamState.combo, effectiveViewCombo) : effectiveViewCombo
      }
      const tool = hasStream ? (streamState.tool || view.tool) : view.tool
      const changedAt = hasStream
        ? (streamState.changedAt || view.changedAt)
        : (typeof view.changedAt === 'number' && Number.isFinite(view.changedAt) ? view.changedAt : 0)

      return {
        score,
        tool: typeof tool === 'string' ? tool : '',
        changedAt: typeof changedAt === 'number' && Number.isFinite(changedAt) ? changedAt : 0,
        sessionId,
        completed: streamState.sessionId === sessionId ? streamState.completed : [],
        acknowledgeCompleted: (id) => {
          if (streamRef.current.sessionId === sessionId) {
            streamRef.current.completed = streamRef.current.completed.filter((item) => item.id > id)
          }
        },
      }
    }

    // ---------------------------------------------------------------------
    // Presentation tiers. No XP, no levels, no achievements — only intensity.
    // ---------------------------------------------------------------------
    /**
     * @param combo - current combo count.
     * @returns the presentation tier for that count.
     */
    function tierOf(combo, colorTheme = 'classic') {
      const theme = COLOR_THEMES[colorTheme] ?? COLOR_THEMES.classic
      if (combo >= 1000000) {
        return {
          id: 'rainbow',
          shake: true,
          rainbow: true,
          accent: '#ff007f',
          halo: 'rgba(255, 0, 128, 0.65)',
          spark: '#ffffff',
          gradient: 'linear-gradient(90deg, #ff0055, #ff5500, #ffbb00, #00e676, #00e5ff, #2979ff, #d500f9, #ff0055)',
        }
      }
      if (colorTheme === 'classic' || !COLOR_THEMES[colorTheme]) {
        if (combo >= 500) return {
          id: 'blaze', shake: true, accent: '#fde047',
          halo: 'rgba(253, 224, 71, 0.65)', spark: '#ffffff',
          gradient: 'linear-gradient(135deg, #f43f5e 0%, #fbbf24 35%, #00f0ff 70%, #c084fc 100%)',
        }
        if (combo >= 300) return {
          id: 'blaze', shake: true, accent: '#f43f5e',
          halo: 'rgba(244, 63, 94, 0.62)', spark: '#ffe4e6',
          gradient: 'linear-gradient(135deg, #f43f5e 0%, #fb7185 100%)',
        }
        if (combo >= 200) return {
          id: 'blaze', shake: true, accent: '#00f0ff',
          halo: 'rgba(0, 240, 255, 0.58)', spark: '#cffafe',
          gradient: 'linear-gradient(135deg, #00f0ff 0%, #38bdf8 100%)',
        }
        if (combo >= 100) return {
          id: 'blaze', shake: true, accent: '#c084fc',
          halo: 'rgba(192, 132, 252, 0.55)', spark: '#f3e8ff',
          gradient: 'linear-gradient(135deg, #c084fc 0%, #d946ef 100%)',
        }
        if (combo >= 50) return {
          id: 'blaze', shake: true, accent: '#ff936b',
          halo: 'rgba(255, 113, 65, 0.55)', spark: '#ffd6a8',
          gradient: 'linear-gradient(135deg, #ff936b 0%, #fbbf24 100%)',
        }
        if (combo >= 20) return {
          id: 'hot', shake: true, accent: '#ffd968',
          halo: 'rgba(255, 197, 54, 0.48)', spark: '#fff0b0',
          gradient: 'linear-gradient(135deg, #ffd968 0%, #fde047 100%)',
        }
        if (combo >= 10) return {
          id: 'warm', shake: false, accent: '#b9ee72',
          halo: 'rgba(158, 225, 73, 0.42)', spark: '#e3ffb0',
          gradient: 'linear-gradient(135deg, #b9ee72 0%, #a3e635 100%)',
        }
        return {
          id: 'calm', shake: false, accent: '#9be779',
          halo: 'rgba(117, 213, 82, 0.36)', spark: '#d7ffc3',
          gradient: 'linear-gradient(135deg, #9be779 0%, #86efac 100%)',
        }
      }

      const stops = theme.stops
      let chosen = stops[0]
      for (const stop of stops) {
        if (combo >= stop.at) chosen = stop
      }
      return {
        id: combo >= 50 ? 'blaze' : combo >= 20 ? 'hot' : combo >= 10 ? 'warm' : 'calm',
        shake: combo >= 20,
        accent: chosen.color,
        halo: chosen.halo,
        spark: '#ffffff',
        gradient: `linear-gradient(135deg, ${chosen.color} 0%, #ffffff 120%)`,
      }
    }

    const PLACEMENT = {
      'top-right': { top: true, right: true },
      'top-left': { top: true, right: false },
      'bottom-right': { top: false, right: true },
      'bottom-left': { top: false, right: false },
    }

    function paintedTier(shown, paint) {
      const baseTier = tierOf(shown, paint.colorTheme)
      // Presets choose particle motion; the count alone chooses the palette.
      const tier = { ...baseTier }
      if (paint.accentColor && !baseTier.rainbow) {
        tier.accent = paint.accentColor
        tier.spark = paint.accentColor
        const rgb = [1, 3, 5].map(at => parseInt(paint.accentColor.slice(at, at + 2), 16)).join(',')
        tier.halo = `rgba(${rgb},.45)`
      }
      if (paint.glow === 0) tier.halo = 'transparent'
      return tier
    }

    function hudPosition(paint, shown, side) {
      return {
        position: 'fixed',
        zIndex: 21,
        display: 'flex',
        flexDirection: 'column',
        alignItems: side.right ? 'flex-end' : 'flex-start',
        gap: '5px',

        '--dsh-combo-shake': `${paint.shakeIntensity}px`,
        '--dsh-combo-pop-scale': 1.12 + Math.min(25, Math.max(0, shown - paint.powerThreshold)) * .004,
        fontFamily: '"Arial Black", "Helvetica Neue", Arial, sans-serif',
        pointerEvents: 'none',
        userSelect: 'none',
        // `--dsh-frame-top-clearance` is published by the frame (window chrome);
        // the fallback keeps the badge clear of the traffic lights.
        top: side.top ? `calc(var(--dsh-frame-top-clearance, 48px) + ${paint.offsetY}px)` : 'auto',
        bottom: side.top ? 'auto' : `calc(${paint.offsetY + 8}px + env(safe-area-inset-bottom, 0px))`,
        right: side.right ? `${paint.offsetX}px` : 'auto',
        left: side.right ? 'auto' : `${paint.offsetX}px`,
      }
    }

    function HudMeter({ paint, tier, shown, side, pop, ghostShown = false, paintMotion,
      timerDuration, timerStart, timerElapsed = 0, timerTitle, burstId, running = true }) {
      const preset = paint.preset
      const strongMotion = paint.animation === 'strong'
      // PowerMode's meter is unboxed: a bright bar over a bold count-colored multiplier.
      const isRainbow = tier.id === 'rainbow' || tier.rainbow === true
      const rainbowGradient = 'linear-gradient(90deg, #ff0055, #ff5500, #ffbb00, #00e676, #00e5ff, #2979ff, #d500f9, #ff0055)'

      const badgeStyle = {
        display: 'inline-flex',
        alignItems: 'baseline',
        justifyContent: 'center',
        position: 'relative',
        zIndex: 1,
        minWidth: '96px',
        gap: '4px',
        padding: '7px 6px 3px',
        marginTop: '12px',
        background: 'none',
        border: 'none',
        color: paint.numberColor || tier.accent,
        fontVariantNumeric: 'tabular-nums',
        fontStyle: 'italic',
        fontWeight: 900,
        lineHeight: 1.05,
        letterSpacing: '-0.045em',
        transformOrigin: side.right ? 'right center' : 'left center',
        opacity: ghostShown ? 0.55 : 1,
      }

      const numberStyle = {
        display: 'inline-block',
        lineHeight: 1.05,
        paddingRight: '0.1em',
        paddingBottom: '0.08em',
        fontSize: tier.id === 'calm' ? '56px' : tier.id === 'warm' ? '60px' : tier.id === 'hot' ? '64px' : '68px',
        textShadow: isRainbow && !paint.numberColor
          ? 'none'
          : `0 2px 3px rgba(0,0,0,.3), 0 0 ${16 * paint.glow}px ${tier.halo}, 0 0 ${34 * paint.glow}px ${tier.halo}`,
        ...(isRainbow && !paint.numberColor ? {
          backgroundImage: rainbowGradient,
          backgroundSize: '200% auto',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          color: 'transparent',
          animation: paintMotion ? 'dshcombo-rainbow 2.5s linear infinite' : 'none',
          filter: `drop-shadow(0 2px 4px rgba(0,0,0,0.4)) drop-shadow(0 0 ${10 * paint.glow}px rgba(255, 0, 128, 0.7)) drop-shadow(0 0 ${20 * paint.glow}px rgba(0, 229, 255, 0.6))`,
        } : {}),
      }

      const multiplierStyle = {
        ...numberStyle,
        fontSize: '44px',
        letterSpacing: '-0.04em',
        paddingRight: '0.06em',
        paddingBottom: '0.06em',
      }

      const barStyle = {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: `${paint.barHeight}px`,
        transformOrigin: 'left center',
        transform: running ? 'scaleX(0)' : 'scaleX(1)',
        animation: !running ? 'none' : paintMotion && isRainbow && !paint.numberColor
          ? `dshcombo-countdown ${timerDuration}ms linear forwards, dshcombo-rainbow 2.5s linear infinite`
          : `dshcombo-countdown ${timerDuration}ms linear forwards`,
        animationDelay: paintMotion && isRainbow && !paint.numberColor
          ? `-${Math.min(timerElapsed, timerDuration)}ms, 0ms`
          : `-${Math.min(timerElapsed, timerDuration)}ms`,
        background: paint.numberColor || (isRainbow ? rainbowGradient : tier.accent),
        backgroundSize: isRainbow && !paint.numberColor ? '200% 100%' : 'auto',
        boxShadow: isRainbow && !paint.numberColor
          ? `0 0 ${14 * paint.glow}px rgba(255, 0, 128, 0.8), 0 0 ${28 * paint.glow}px rgba(0, 229, 255, 0.7)`
          : `0 3px 0 ${tier.accent}, 0 0 ${16 * paint.glow}px ${tier.halo}, 0 0 ${30 * paint.glow}px ${tier.halo}`,
      }

      return h('div', { style: { position: 'relative', display: 'inline-flex', overflow: 'visible', isolation: 'isolate' } },
        paintMotion && paint.particles && burstId != null && h(ParticleBurst, {
          key: `burst-${burstId}`, tier, preset, config: paint, id: burstId, top: side.top, right: side.right,
        }),
        h('div', {
          key: `badge-${pop}`,
          'data-dsh-combo-badge': tier.id,
          'aria-hidden': 'true',
          style: {
            ...badgeStyle,
            animation: paintMotion && shown >= paint.powerThreshold && pop > 0
              ? `dshcombo-pop${strongMotion ? '-strong' : ''}-${pop % MOTION_RING} 360ms cubic-bezier(0.16, 1, 0.3, 1)${paint.shake && paint.shakeIntensity > 0 ? `, dshcombo-shake-${pop % MOTION_RING} 200ms ease-out` : ''}`
              : 'none',
          },
        },
        h('span', { style: numberStyle }, formatComboNumber(shown)),
        h('span', { style: multiplierStyle }, '×'),
        paint.showTimer && h('span', {
          key: `timer-${timerStart}`, style: barStyle, 'data-dsh-combo-bar': '',
          'data-dsh-combo-timer-start': timerStart, title: timerTitle,
        })))
    }

    function ComboHud({ sessions, uiSession, t: translate, openFullSettings }) {
      const hostConfig = useSyncExternalStore(subscribeConfig, readConfigValue, readConfigValue)
      const [appearance, setAppearance] = useState(readAppearance)
      // The settings page may clear a local override it just replaced with the
      // profile value, so this panel follows storage instead of owning it.
      useEffect(() => {
        const sync = () => setAppearance(readAppearance())
        overrideListeners.add(sync)
        return () => overrideListeners.delete(sync)
      }, [])
      const config = useMemo(() => ({ ...hostConfig, ...appearance }), [hostConfig, appearance])
      const customize = (key, value) => {
        const next = cleanAppearance({ ...readAppearance(), [key]: value })
        if (key === 'preset') storageRemove(PRESET_STORAGE_KEY)
        storageSet(CUSTOM_STORAGE_KEY, JSON.stringify(next))
        setAppearance(next)
      }
      const reducedMotion = useReducedMotion()
      const combo = useCombo(sessions, uiSession, config)
      const score = combo.score
      const tool = combo.tool
      const sessionId = combo.sessionId
      const [lastCall, setLastCall] = useState(() => ({ sessionId, at: score > 0 ? combo.changedAt || Date.now() : 0 }))
      const timerPaint = useRef({ key: null, elapsed: 0 })
      const [pop, setPop] = useState(0)
      const [gain, setGain] = useState(null)
      const [particles, setParticles] = useState(null)
      const [ghost, setGhost] = useState(null)
      const [recap, setRecap] = useState(null)
      const [milestone, setMilestone] = useState(null)
      const [quickOpen, setQuickOpen] = useState(false)
      const maxStreakRef = useRef(0)
      const [expired, setExpired] = useState(false)
      const [pinState, setPinState] = useState(() => loadPin(sessionId, score))
      // The previously observed cut, so one score can be read as a transition:
      // same session and a smaller score means the Host closed a run.
      const track = useRef({ sessionId: undefined, score: 0, tool: '' })
      const completionTrack = useRef({ sessionId: undefined, id: 0 })

      const motion = config.animation !== 'off' && !reducedMotion
      // A streak belongs to the conversation that earned it: another session's
      // pin must never be painted over this one's score, even for one frame
      // before the effect below swaps the record in.
      const pin = pinState.sessionId === sessionId ? pinState : IDLE_PIN
      // What the user is watching: the running count, or the kept streak.
      const streak = pin.active ? pin.base + score : score

      // Also listen to external preview triggers (e.g. from Settings page)
      const [forcePreview, setForcePreview] = useState(null)
      useEffect(() => {
        let previewTimer = null
        const handlePreview = (opts = {}) => {
          setPop(token => token + 1)
          setForcePreview({
            value: opts.combo || 18,
            tool: opts.tool || '预览',
            config: opts.config,
            at: Date.now(),
          })
          if (previewTimer) clearTimeout(previewTimer)
          previewTimer = setTimeout(() => {
            setForcePreview(null)
          }, 3500)
        }
        previewTriggerListeners.add(handlePreview)
        return () => {
          previewTriggerListeners.delete(handlePreview)
          if (previewTimer) clearTimeout(previewTimer)
        }
      }, [])

      useEffect(() => {
        const prior = track.current
        track.current = { sessionId, score, tool }
        if (prior.sessionId !== sessionId) {
          // A different conversation is not a transition: adopt its value and
          // its own pin as the baseline instead of reading a reset into it.
          setLastCall({ sessionId, at: score > 0 ? combo.changedAt || Date.now() : 0 })
          setGhost(null)
          setRecap(null)
          setMilestone(null)
          maxStreakRef.current = 0
          setGain(null)
          setParticles(null)
          setPop(0)
          setExpired(false)
          setPinState(loadPin(sessionId, score))
          completionTrack.current = { sessionId, id: 0 }
          return undefined
        }
        const completed = (combo.completed || []).filter((item) => item.id > completionTrack.current.id)
        const before = completed.length > 0 ? Math.max(prior.score, completed[0].score) : prior.score
        if (completed.length > 0 || score < before) {
          const finished = completed.length > 0
            ? before + completed.slice(1).reduce((total, item) => total + item.score, 0)
            : before
          const finishedTool = completed.length > 0 ? completed[completed.length - 1].tool : prior.tool
          if (completed.length > 0) {
            const id = completed[completed.length - 1].id
            completionTrack.current = { sessionId, id }
            combo.acknowledgeCompleted(id)
          }
          if (score > 0) setLastCall({ sessionId, at: combo.changedAt || Date.now() })
          // The Host closed a run (turn boundary, or an opted-in idle break).
          if (pin.active) {
            const next = { sessionId, active: true, base: pin.base + finished }
            savePin(sessionId, next, score)
            setPinState(next)
          } else if (finished >= GHOST_MIN && config.pinPromptMs > 0) {
            // Offer the just-finished run for a moment: pinning has to be
            // clickable after the number would otherwise be gone.
            setGhost({ value: finished, tool: finishedTool, at: Date.now() })
          }
          if (config.recapCard && finished >= 5) {
            const peak = Math.max(finished, maxStreakRef.current)
            const grade = peak >= 1000000 ? 'EX' : peak >= 100 ? 'SSS' : peak >= 50 ? 'SS' : peak >= 25 ? 'S' : peak >= 12 ? 'A' : 'B'
            setRecap({ count: finished, peak, tool: finishedTool, grade, at: Date.now() })
          }
          maxStreakRef.current = 0
          return undefined
        }
        if (score <= before) return undefined

        // A kept streak is written on every call, so a reload lands back inside
        // the run it was watching instead of on a stale number.
        if (pin.active) savePin(sessionId, pin, score)
        maxStreakRef.current = Math.max(maxStreakRef.current, streak)
        setLastCall({ sessionId, at: combo.changedAt || Date.now() })
        if (!config.enabled) return undefined
        setPop((token) => token + 1)
        const isCrit = (score - before) >= 3
        if (config.showGain) setGain({ id: score, delta: score - before, crit: isCrit })
        if (config.showMilestones) {
          for (const ms of COMBO_MILESTONES) {
            if (streak >= ms.at && (streak - (score - before)) < ms.at) {
              setMilestone({ ...ms, id: streak, at: Date.now() })
              break
            }
          }
        }
        const frequency = Math.max(1, Math.round(config.effectFrequency))
        if (motion && config.particles && streak >= config.powerThreshold && Math.floor(score / frequency) > Math.floor(before / frequency)) setParticles({ id: pop + 1 })
        if (config.sound && streak >= config.soundFrom) playBlip(streak, tierOf(streak).id, config.soundVolume, false, config.soundTheme)
        return undefined
      }, [sessionId, score, tool, combo.completed, pin.active, pin.base, config, motion, streak])

      // Each transient decoration clears itself; React runs these cleanups on unmount too.
      useEffect(() => {
        if (gain === null) return undefined
        const timer = setTimeout(() => setGain(null), 900)
        return () => clearTimeout(timer)
      }, [gain])

      useEffect(() => {
        if (particles === null) return undefined
        const timer = setTimeout(() => setParticles(null), config.effectDurationMs + 80)
        return () => clearTimeout(timer)
      }, [particles, config.effectDurationMs])

      useEffect(() => {
        if (ghost === null) return undefined
        const timer = setTimeout(() => setGhost(null), config.pinPromptMs)
        return () => clearTimeout(timer)
      }, [ghost, config.pinPromptMs])

      useEffect(() => {
        if (milestone === null) return undefined
        const timer = setTimeout(() => setMilestone(null), 3200)
        return () => clearTimeout(timer)
      }, [milestone])

      useEffect(() => {
        if (recap === null) return undefined
        const timer = setTimeout(() => setRecap(null), 5200)
        return () => clearTimeout(timer)
      }, [recap])

      // The idle break the Host already applies to its fold, mirrored on screen:
      // a kept streak is exempt, because a pin says "do not drop this".
      useEffect(() => {
        setExpired(false)
        if (config.expireMs <= 0 || pin.active || score <= 0) return undefined
        const elapsed = combo.changedAt > 0 ? Math.max(0, Date.now() - combo.changedAt) : 0
        if (elapsed >= config.expireMs) {
          setExpired(true)
          return undefined
        }
        const timer = setTimeout(() => setExpired(true), config.expireMs - elapsed)
        return () => clearTimeout(timer)
      }, [sessionId, score, combo.changedAt, config.expireMs, pin.active])

      const togglePin = () => {
        if (pin.active) {
          // Clearing is explicit: the kept streak is dropped, and the HUD falls
          // back to whatever the current run has counted.
          savePin(sessionId, IDLE_PIN, score)
          setPinState(IDLE_PIN)
          setGhost(null)
          return
        }
        // Pinning from the keep-prompt adopts the finished run's value.
        const next = { sessionId, active: true, base: ghost === null ? 0 : ghost.value }
        savePin(sessionId, next, score)
        setPinState(next)
        setGhost(null)
      }

      const ghostShown = forcePreview === null && ghost !== null && streak <= 0 && !pin.active
      const isPreview = forcePreview !== null
      const shown = isPreview ? forcePreview.value : (streak > 0 ? streak : (ghostShown ? ghost.value : 0))
      if (!isPreview && (!config.enabled || ((expired || shown <= 0) && !quickOpen && recap === null))) {
        return null
      }

      const paint = forcePreview?.config ?? config
      const paintMotion = paint.animation !== 'off' && !reducedMotion
      const preset = paint.preset
      const showCount = isPreview || (!expired && shown > 0)
      const tier = paintedTier(shown, paint)
      const timerDuration = ghostShown ? config.pinPromptMs : paint.expireMs > 0 && !pin.active ? paint.expireMs : paint.timerMs
      const timerStart = forcePreview?.at ?? (ghostShown ? ghost.at : lastCall.sessionId === sessionId ? lastCall.at : combo.changedAt)
      // Changing the delay of a running CSS animation would double-count elapsed
      // time. Snapshot it only when the bar (or its animated badge) remounts.
      const timerKey = `${sessionId}:${timerStart}:${timerDuration}:${pop}:${paint.showTimer}`
      if (timerPaint.current.key !== timerKey) {
        timerPaint.current = { key: timerKey, elapsed: timerStart > 0 ? Math.max(0, Date.now() - timerStart) : timerDuration }
      }
      const timerElapsed = timerPaint.current.elapsed
      const changePreset = (event) => {
        const next = event.target.value
        if (!Object.hasOwn(PRESETS, next)) return
        customize('preset', next)
        setGain(null)
        setPop((token) => token + 1)
        if (motion && config.particles) setParticles({ id: pop + 1 })
      }
      const resetAppearance = () => {
        storageRemove(CUSTOM_STORAGE_KEY)
        storageRemove(PRESET_STORAGE_KEY)
        setAppearance({})
        setParticles(null)
        setGain(null)
      }
      const previewEffect = () => {
        setPop(token => token + 1)
        setGain(null)
        if (motion && config.particles) setParticles({ id: pop + 1 })
      }
      const side = PLACEMENT[paint.position] ?? PLACEMENT['top-right']
      const shownTool = isPreview ? forcePreview.tool : localizedActivity(streak > 0 ? tool : (ghostShown ? ghost.tool : ''), translate)

      const style = hudPosition(paint, shown, side)

      const toolStyle = {
        fontSize: '11px',
        lineHeight: 1.5,
        fontFamily: 'var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        color: 'var(--dsw-alias-label-secondary, #aaa)',
        opacity: ghostShown ? 0.5 : 0.75,
        maxWidth: 'min(240px, calc(100vw - 36px))',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        textAlign: side.right ? 'right' : 'left',
      }

      const gainStyle = {
        position: 'absolute',
        top: '-16px',
        right: side.right ? '28px' : 'auto',
        left: side.right ? 'auto' : 0,
        fontSize: '12px',
        fontWeight: 700,
        color: tier.accent,
        whiteSpace: 'nowrap',
        maxWidth: 'min(240px, calc(100vw - 36px))',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        textShadow: `0 0 12px ${tier.halo}`,
        animation: motion ? `dshcombo-float-${pop % MOTION_RING} 760ms ease-out forwards` : 'none',
      }

      const pinStyle = {
        pointerEvents: 'auto',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '24px',
        height: '28px',
        padding: 0,
        lineHeight: 1,
        borderRadius: '4px',
        border: 'none',
        background: 'transparent',
        color: pin.active ? tier.accent : 'var(--dsw-alias-label-secondary, #aaa)',
        opacity: pin.active ? 1 : 0.45,
        transition: 'opacity 160ms ease, color 160ms ease',
      }

      return h(
        'div',
        {
          'data-dsh-combo': tier.id,
          role: 'group',
          'aria-label': `${shown} ${settingsText(translate, 'comboCount')}`,
          'data-dsh-combo-score': String(shown),
          'data-dsh-combo-preset': preset,
          'data-dsh-combo-pinned': pin.active ? 'true' : 'false',
          'data-dsh-combo-ghost': ghostShown ? 'true' : 'false',
          style,
        },
        paint.screenVignette && showCount && h(ScreenVignette, { tier, streak: shown, motion: paintMotion }),
        !isPreview && showCount && paint.showGain && gain !== null && h('div', { key: `gain-${pop}`, style: gainStyle, 'aria-hidden': 'true' },
          paint.showCrit && gain.crit && h('span', {
            style: {
              fontSize: '10px',
              fontWeight: 900,
              padding: '1px 5px',
              borderRadius: '3px',
              background: '#f59e0b',
              color: '#000000',
              marginRight: '5px',
              letterSpacing: '-0.02em',
              boxShadow: '0 0 8px rgba(245, 158, 11, 0.6)',
            },
          }, 'CRIT!'),
          `+${gain.delta}${paint.showToolName && shownTool ? ` ${shownTool}` : ''}`),
        !isPreview && showCount && paint.showMilestones && milestone !== null && h('div', {
          key: `milestone-${milestone.id}`,
          'data-dsh-combo-milestone': String(milestone.at),
          style: {
            fontSize: '11px',
            fontWeight: 800,
            padding: '2px 8px',
            borderRadius: '999px',
            background: 'rgba(0, 0, 0, 0.75)',
            border: `1px solid ${tier.accent}`,
            color: tier.accent,
            boxShadow: `0 0 14px ${tier.halo}`,
            whiteSpace: 'nowrap',
            animation: 'dshcombo-recap-pop 320ms cubic-bezier(0.16, 1, 0.3, 1)',
            pointerEvents: 'none',
          },
        }, milestone.title),
        showCount && h('div', { key: 'row', style: { display: 'flex', alignItems: 'center', gap: '7px', zoom: paint.scale } },
          h(HudMeter, { key: sessionId, paint, tier, shown, side, pop, ghostShown, paintMotion, timerDuration, timerStart, timerElapsed,
            burstId: isPreview ? (shown >= paint.powerThreshold ? forcePreview.at : null) : particles?.id,
            timerTitle: ghostShown
                ? '连击保留倒计时：点击可跨轮保留本次连击'
                : pin.active
                ? '连击已固定：跨轮持续累加，不受空闲影响'
                : paint.expireMs > 0
                ? `连击倒计时：闲置 ${paint.expireMs >= 60000 && paint.expireMs % 60000 === 0 ? `${paint.expireMs / 60000} 分钟` : `${paint.expireMs / 1000} 秒`} 后清零，思考或调用时重新补满`
                : '连击保持中：无限模式，不随空闲时间衰减',
          }),
          !isPreview && h('button', {
            key: 'pin',
            type: 'button',
            'data-dsh-combo-pin': pin.active ? 'on' : 'off',
            'aria-label': settingsText(translate, pin.active ? 'ui.streakKept' : 'ui.keepStreak'),
            title: pin.active
              ? settingsText(translate, 'ui.pinnedActive')
              : settingsText(translate, 'ui.clickToPin'),
            'aria-pressed': pin.active,
            onClick: togglePin,
            style: pinStyle,
          },
            h('svg', {
              viewBox: '0 0 24 24',
              width: '14',
              height: '14',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: '1.8',
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              'aria-hidden': 'true',
            },
              h('path', { d: 'M16 3 21 8 17 9 14 12 13 16 10 18 6 13 11 12 14 9 15 5Z' }),
              h('path', { d: 'm3 21 8-8' }),
            ),
          ),
        ),
        (showCount || quickOpen) && h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', maxWidth: 'calc(100vw - 36px)' } },
          showCount && paint.showToolName && shownTool !== '' && h('div', { style: toolStyle, 'aria-hidden': 'true' }, shownTool),
          !isPreview && showCount && h('select', {
            'data-dsh-combo-preset-select': '',
            'aria-label': settingsText(translate, 'presetSelect'),
            title: settingsText(translate, 'presetSelect'),
            value: preset,
            onChange: changePreset,
            style: {
              pointerEvents: 'auto', cursor: 'pointer', background: 'transparent',
              color: tier.accent, border: 'none', borderRadius: '3px',
              fontSize: '10px', padding: '2px', maxWidth: '70px',
            },
          }, Object.keys(PRESETS).map((value) => h('option', { key: value, value }, settingsText(translate, 'ui.presets.' + value)))),
          !isPreview && h(AppearanceSettings, {
            config, customize, onReset: resetAppearance,
            onPreview: showCount ? previewEffect : () => triggerGlobalPreview({ config, tool: settingsText(translate, 'previewLabel') }),
            side, translate, openFullSettings, open: quickOpen, setOpen: setQuickOpen,
          }),
        ),
        !isPreview && paint.recapCard && recap !== null && h('div', {
          key: `recap-${recap.at}`,
          'data-dsh-combo-recap': recap.grade,
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 12px',
            borderRadius: '10px',
            background: 'var(--dsw-alias-bg-overlay, rgba(15, 23, 42, 0.92))',
            border: `1.5px solid ${tier.accent}`,
            boxShadow: `0 8px 24px -2px rgba(0,0,0,0.45), 0 0 16px ${tier.halo}`,
            backdropFilter: 'blur(12px)',
            color: '#f8fafc',
            pointerEvents: 'auto',
            animation: 'dshcombo-recap-pop 360ms cubic-bezier(0.16, 1, 0.3, 1)',
            marginTop: '4px',
            maxWidth: 'min(320px, calc(100vw - 36px))',
          },
        },
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              background: recap.grade === 'EX'
                ? 'linear-gradient(90deg, #ff0055, #ffbb00, #00e5ff, #d500f9)'
                : recap.grade === 'SSS'
                ? 'linear-gradient(135deg, #f59e0b, #ef4444)'
                : 'linear-gradient(135deg, #3b82f6, #10b981)',
              fontWeight: 900,
              fontSize: '13px',
              color: '#ffffff',
              boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
              fontStyle: 'italic',
            },
          }, recap.grade),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', flex: 1, minWidth: 0 } },
            h('span', { style: { fontSize: '11px', fontWeight: 700, color: tier.accent } }, '回合战报结算 (Turn Recap)'),
            h('span', { style: { fontSize: '10px', color: '#cbd5e1', lineHeight: 1.3 } },
              `完成 ${formatComboNumber(recap.count)} 次连携，峰值 ${formatComboNumber(recap.peak)}×，达成 ${recap.grade} 级智能心流`)),
          h('button', {
            type: 'button',
            onClick: () => setRecap(null),
            style: {
              padding: '2px 6px',
              fontSize: '11px',
              color: '#94a3b8',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
            },
          }, '✕')),
      )
    }

    const SETTINGS_COPY = {
      title: ['连击设置', 'Combo settings'],
      summary: ['连击计数、外观与音效', 'Combo scoring, appearance, and sound'],
      categories: ['设置分类', 'Settings categories'],
      rules: ['计数规则', 'Scoring'],
      appearance: ['HUD 外观', 'HUD appearance'],
      effects: ['动效', 'Effects'],
      sound: ['音效', 'Sound'],
      scoring: ['连击来源', 'Count sources'],
      timing: ['计时与保留', 'Timing and streaks'],
      placement: ['位置与尺寸', 'Placement and size'],
      colors: ['颜色与显示', 'Color and visibility'],
      motion: ['动效预设', 'Motion preset'],
      particles: ['粒子与震动', 'Particles and shake'],
      extras: ['额外反馈', 'Additional feedback'],
      soundDesign: ['音色与播放', 'Sound and playback'],
      quick: ['快捷调参', 'Quick tune'],
      local: ['应用于当前浏览器', 'Applied in this browser'],
      profile: ['已与当前配置同步', 'Profile is up to date'],
      openFull: ['打开连击设置', 'Open combo settings'],
      localReset: ['清除本地调整', 'Clear browser overrides'],
      loading: ['正在读取设置…', 'Loading settings…'],
      unavailable: ['当前 profile 未提供连击设置。', 'This profile is not serving combo settings.'],
      readOnly: ['当前 profile 的设置为只读。', 'Settings for this profile are read-only.'],
      save: ['保存更改', 'Save changes'],
      discard: ['放弃更改', 'Discard changes'],
      restore: ['恢复继承值', 'Reset to profile defaults'],
      restoring: ['确认保存后，将恢复 profile 的继承值并清除本地调整。', 'Save to restore the inherited profile values and clear browser overrides.'],
      saving: ['正在保存…', 'Saving…'],
      saved: ['已保存到当前 profile。', 'Saved to this profile.'],
      conflict: ['配置已在别处修改。草稿仍在，请核对后重新保存。', 'Settings changed elsewhere. Review your retained draft before saving again.'],
      refused: ['保存失败。草稿仍可编辑。', 'Saving failed. You can still edit your draft.'],
      preview: ['实时预览', 'Live preview'],
      sampleStart: ['起始连击', 'Starting count'],
      profileScope: ['当前配置方案', 'Current profile'],
      pendingCount: ['{count} 项更改待保存', 'Unsaved changes ({count})'],
      fineTune: ['调整粒子与震动参数', 'Adjust particle and shake settings'],
      offsets: ['微调边缘间距', 'Adjust edge offsets'],
      previewHud: ['在屏幕上预览', 'Preview on screen'],
      sample: ['模拟连击 +1', 'Simulate +1'],
      sampleSource: ['预览活动', 'Preview activity'],
      audition: ['试听', 'Audition'],
      automatic: ['自动', 'Auto'],
      turnOnly: ['随回合重置', 'Reset at turn boundary'],
      badColor: ['输入六位十六进制色号，例如 #38BDF8。', 'Enter a six-digit hex color, such as #38BDF8.'],
      enabled: ['显示连击 HUD', 'Show combo HUD'],
      includeSubagents: ['计入子智能体', 'Count subagents'],
      comboMode: ['计数模式', 'Counting mode'],
      'mode.hybrid': ['输出与工具', 'Output and tools'],
      'mode.tokens': ['仅流式输出', 'Streaming output'],
      'mode.tools': ['回合与工具', 'Rounds and tools'],
      tokensPerCombo: ['每次连击所需 Token', 'Tokens per hit'],
      excludeTools: ['排除工具', 'Excluded tools'],
      excludeHint: ['用逗号或空格分隔工具名。', 'Separate tool names with commas or spaces.'],
      timerMs: ['倒计时', 'Countdown'],
      timerHint: ['活动时重新充满。', 'Refills when activity resumes.'],
      expireMs: ['空闲重置', 'Idle reset'],
      expireHint: ['设置为 0 时随回合重置。', 'Set to 0 to reset at the turn boundary.'],
      pinPromptMs: ['保留连击提示', 'Keep-streak prompt'],
      pinHint: ['回合结束后保留提示的时长。0 为关闭。', 'Time to offer keeping a streak after a turn. Set to 0 to turn it off.'],
      position: ['停靠角落', 'Screen corner'],
      'corner.top-left': ['左上', 'Top left'],
      'corner.top-right': ['右上', 'Top right'],
      'corner.bottom-left': ['左下', 'Bottom left'],
      'corner.bottom-right': ['右下', 'Bottom right'],
      scale: ['缩放', 'Scale'],
      offsetX: ['水平间距', 'Horizontal offset'],
      offsetY: ['垂直间距', 'Vertical offset'],
      barHeight: ['计时条高度', 'Countdown bar height'],
      colorTheme: ['段位配色', 'Tier palette'],
      accentColor: ['强调色', 'Accent color'],
      numberColor: ['计数颜色', 'Counter color'],
      glow: ['光晕强度', 'Glow strength'],
      showTimer: ['显示计时条', 'Show countdown bar'],
      showToolName: ['显示当前活动', 'Show current activity'],
      showGain: ['显示连击增量', 'Show hit increments'],
      preset: ['特效样式', 'Effect preset'],
      animation: ['动画强度', 'Motion intensity'],
      'animation.off': ['关闭', 'Off'],
      'animation.normal': ['标准', 'Standard'],
      'animation.strong': ['增强', 'Strong'],
      powerThreshold: ['特效起始连击', 'Start effects at'],
      effectFrequency: ['特效触发间隔', 'Hits between effects'],
      particlesOn: ['启用粒子', 'Enable particles'],
      particleCount: ['粒子数', 'Particle count'],
      particleSize: ['粒子大小', 'Particle size'],
      particleSpread: ['扩散范围', 'Particle spread'],
      effectDurationMs: ['特效时长', 'Effect duration'],
      shake: ['连击震动', 'Shake on hit'],
      shakeIntensity: ['震动幅度', 'Shake distance'],
      screenVignette: ['屏幕边缘光晕', 'Screen edge glow'],
      recapCard: ['回合总结卡片', 'Turn recap card'],
      showMilestones: ['里程碑提示', 'Milestone notices'],
      showCrit: ['高增量标记', 'Large hit indicator'],
      soundOn: ['启用连击音效', 'Enable hit sounds'],
      soundTheme: ['音色', 'Sound theme'],
      soundVolume: ['音量', 'Volume'],
      soundFrom: ['音效起始连击', 'Start sounds at'],
      presetSelect: ['连击特效样式', 'Combo effect preset'],
      previewLabel: ['预览', 'Preview'],
      colorValue: ['色号', 'Hex color'],
      comboCount: ['连击', 'combo'],
    }

    function settingsText(translate, key) {
      const translated = typeof translate === 'function' ? translate(key) : undefined
      return translated && translated !== key ? translated : (SETTINGS_COPY[key]?.[0] ?? zhDict[key] ?? key)
    }

    const ACTIVITY_LABELS = { '思考': 'ui.thinking', '输出': 'ui.output', '工具': 'ui.tool', '子智能体': 'ui.subagent' }
    function localizedActivity(activity, translate) {
      const parts = activity.split(': ')
      return parts.map((part) => Object.hasOwn(ACTIVITY_LABELS, part) ? settingsText(translate, ACTIVITY_LABELS[part]) : part).join(': ')
    }

    function cleanToolNames(raw) {
      const names = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,，\s]+/)
      return [...new Set(names.filter((name) => typeof name === 'string').map((name) => name.trim().toLowerCase()).filter(Boolean))]
    }

    function pageConfig(raw) {
      const source = raw && typeof raw === 'object' ? raw : {}
      const fields = {}
      for (const key of Object.keys(CONFIG_DEFAULTS)) {
        const value = source[key]
        fields[key] = value && typeof value.get === 'function' ? value.get() : value
      }
      for (const key of Object.keys(CUSTOM_RANGES)) {
        if (typeof fields[key] === 'string' && fields[key].trim()) fields[key] = Number(fields[key])
      }
      const config = { ...CONFIG_DEFAULTS, ...cleanAppearance(fields) }
      for (const [key, fallback] of Object.entries(CONFIG_DEFAULTS)) {
        if (typeof fallback !== 'boolean') continue
        if (fields[key] === true || fields[key] === 'true') config[key] = true
        else if (fields[key] === false || fields[key] === 'false') config[key] = false
      }
      config.excludeTools = Array.isArray(fields.excludeTools) ? cleanToolNames(fields.excludeTools) : []
      return config
    }

    const CONFIG_PAGE_CSS = `
.dsh-combo-surface {
  --combo-bg: var(--dsw-alias-bg-layer-1, #fff);
  --combo-subtle: var(--dsw-alias-bg-module-platform, #f4f5f7);
  --combo-border: var(--dsw-alias-border-l1, #d8dce3);
  --combo-text: var(--dsw-alias-label-primary, #152032);
  --combo-muted: var(--dsw-alias-label-secondary, #546174);
  --combo-brand: var(--dsw-alias-brand-primary, #245dcc);
  --combo-on-brand: var(--dsw-alias-label-primary-inverted, var(--dsw-alias-label-on-brand, #fff));
  --combo-selection: color-mix(in srgb, var(--combo-brand) 12%, var(--combo-bg));
  color: var(--combo-text);
  font: 400 13px/1.5 var(--dsw-font-sans, system-ui, sans-serif);
  text-align: start;
}
.dsh-combo-surface *, .dsh-combo-surface *::before, .dsh-combo-surface *::after { box-sizing: border-box; }
.dsh-combo-surface :is(button, input, select) { font: inherit; }
.dsh-combo-surface :is(button, input, select, summary):focus-visible,
.dsh-combo-gear:focus-visible { outline: 2px solid var(--combo-brand); outline-offset: 2px; }
.dsh-combo-surface h2, .dsh-combo-surface h3, .dsh-combo-surface p { margin: 0; }
.dsh-combo-window { container: dsh-combo-settings / inline-size; }
.dsh-combo-frame { display: grid; border: 1px solid var(--combo-border); border-radius: 14px; background: var(--combo-bg); }
.dsh-combo-header, .dsh-combo-footer {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
  padding: 14px 18px; min-width: 0;
}
.dsh-combo-header { border-bottom: 1px solid var(--combo-border); }
.dsh-combo-header h2 { font-size: 16px; font-weight: 650; }
.dsh-combo-window .dsh-combo-header { padding: 18px; }
.dsh-combo-heading, .dsh-combo-master { display: flex; align-items: center; gap: 10px; }
.dsh-combo-heading h2 { font-size: 19px; line-height: 1.3; letter-spacing: -.025em; }
.dsh-combo-mark {
  display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px;
  background: linear-gradient(140deg, #263548, #101a28); color: #b5efbb;
}
.dsh-combo-master { color: var(--combo-text); font-size: 12px; font-weight: 600; cursor: pointer; }
.dsh-combo-header p, .dsh-combo-hint { font-size: 12px; color: var(--combo-muted); }
.dsh-combo-layout { min-width: 0; }
.dsh-combo-nav {
  display: flex; flex-wrap: wrap; gap: 4px;
  padding: 8px 12px; border-bottom: 1px solid var(--combo-border);
}
.dsh-combo-surface .dsh-combo-nav-item {
  display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 5px 9px;
  color: var(--combo-muted); background: transparent; border: 1px solid transparent;
  border-radius: 7px; cursor: pointer; text-align: start;
}
.dsh-combo-nav-item:hover { background: var(--combo-subtle); }
.dsh-combo-surface .dsh-combo-nav-item.active,
.dsh-combo-surface button.dsh-combo-option[aria-pressed="true"] {
  color: var(--combo-text); background: var(--combo-selection); border-color: color-mix(in srgb, var(--combo-brand) 43%, var(--combo-border));
}
.dsh-combo-window .dsh-combo-nav-item { font-weight: 550; justify-content: center; padding-inline: 12px; }
.dsh-combo-workbench {
  display: grid; align-items: start; gap: 16px; padding: 16px; min-width: 0;
  background: color-mix(in srgb, var(--combo-subtle) 52%, var(--combo-bg));
}
.dsh-combo-fieldset { border: 0; margin: 0; padding: 0; min-width: 0; container: combo-fields / inline-size; }
.dsh-combo-fields { display: grid; gap: 12px; min-width: 0; }
.dsh-combo-group { border: 1px solid var(--combo-border); border-radius: 10px; min-width: 0; background: var(--combo-bg); }
.dsh-combo-group h3 { padding: 9px 12px; font-size: 12px; font-weight: 650; color: var(--combo-muted); background: var(--combo-subtle); border-radius: 9px 9px 0 0; }
.dsh-combo-field {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 5px 12px;
  min-width: 0; padding: 8px 12px; border-top: 1px solid var(--combo-border);
}
.dsh-combo-window .dsh-combo-group h3 {
  padding: 12px 14px; font-size: 14px; color: var(--combo-text); background: transparent;
}
.dsh-combo-window .dsh-combo-field { padding: 10px 14px; gap: 7px 10px; }
.dsh-combo-window .dsh-combo-field:has([data-idle-preset]) { justify-content: flex-start; border-top: 0; padding-top: 0; }
label.dsh-combo-field { cursor: pointer; }
.dsh-combo-detail { border-top: 1px solid var(--combo-border); }
.dsh-combo-detail summary { color: var(--combo-muted); padding: 9px 14px; cursor: pointer; font-size: 12px; }
.dsh-combo-detail[open] > summary { color: var(--combo-text); }
.dsh-combo-field strong { display: block; font-weight: 600; }
.dsh-combo-field small { display: block; color: var(--combo-muted); max-width: 38ch; font-size: 11px; }
.dsh-combo-field:has(:disabled) { opacity: .65; }
.dsh-combo-field :is(input[type=range], input[type=checkbox]) { accent-color: var(--combo-brand); }
.dsh-combo-field input[type=range] { display: block; width: 100%; margin: 0; }
.dsh-combo-field input[type=checkbox] { margin: 0; width: 16px; height: 16px; cursor: pointer; }
.dsh-combo-window input[role=switch] {
  appearance: none; display: inline-grid; align-items: center; flex: none;
  width: 34px; height: 20px; margin: 0; padding: 2px; border-radius: 12px;
  border: 1px solid var(--combo-muted); background: var(--combo-subtle); cursor: pointer;
}
.dsh-combo-window input[role=switch]::before {
  content: ''; width: 14px; height: 14px; border-radius: 50%; background: var(--combo-muted);
}
.dsh-combo-window input[role=switch]:checked { background: var(--combo-brand); border-color: var(--combo-brand); }
.dsh-combo-window input[role=switch]:checked::before { background: var(--combo-on-brand); justify-self: end; }
.dsh-combo-window input[role=switch]:disabled { opacity: .6; cursor: default; }
.dsh-combo-choices, .dsh-combo-inputs, .dsh-combo-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.dsh-combo-inputs, .dsh-combo-choices { flex: 1 0 100%; }
.dsh-combo-corners { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.dsh-combo-inputs input[type=text], .dsh-combo-inputs select, .dsh-combo-simulator select {
  min-height: 31px; min-width: 0; padding: 3px 7px; color: var(--combo-text); background: var(--combo-bg);
  border: 1px solid var(--combo-border); border-radius: 6px;
}
.dsh-combo-inputs input[type=text] { flex: 1 1 90px; }
.dsh-combo-inputs input[aria-invalid=true] { border-color: var(--dsw-alias-danger-primary, #b43137); }
.dsh-combo-inputs input[type=color] { width: 34px; height: 31px; padding: 3px; background: var(--combo-bg); border: 1px solid var(--combo-border); border-radius: 6px; cursor: pointer; }
.dsh-combo-window [data-field=comboMode] .dsh-combo-choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.dsh-combo-window [data-field=comboMode] button { justify-content: center; min-height: 42px; line-height: 1.25; }
.dsh-combo-window [data-field=colorTheme] .dsh-combo-choices {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 76px), 1fr));
}
.dsh-combo-window [data-field=colorTheme] button { display: grid; width: 100%; padding: 6px; font-size: 12px; text-align: start; }
.dsh-combo-swatch { display: flex; height: 7px; overflow: hidden; border-radius: 2px; }
.dsh-combo-swatch i { flex: 1; }
.dsh-combo-value { color: var(--combo-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-combo-surface :is(.dsh-combo-button, .dsh-combo-option) {
  display: inline-flex; align-items: center; gap: 6px; min-height: 31px; padding: 4px 9px;
  color: var(--combo-text); background: var(--combo-bg); border: 1px solid var(--combo-border); border-radius: 7px; cursor: pointer;
}
.dsh-combo-surface :is(.dsh-combo-button, .dsh-combo-option):hover:enabled { background: var(--combo-subtle); }
.dsh-combo-surface :is(.dsh-combo-button, .dsh-combo-option):disabled { cursor: default; opacity: .5; }
.dsh-combo-surface .dsh-combo-button.primary, .dsh-combo-surface .dsh-combo-button.primary:hover:enabled {
  background: var(--combo-brand); color: var(--combo-on-brand); border-color: var(--combo-brand);
}
.dsh-combo-surface .dsh-combo-button.primary:disabled {
  opacity: 1; color: var(--combo-muted); background: var(--combo-subtle); border-color: var(--combo-border);
}
.dsh-combo-surface .dsh-combo-button.quiet { border-color: transparent; background: transparent; color: var(--combo-muted); }
.dsh-combo-footer { border-top: 1px solid var(--combo-border); border-radius: 0 0 13px 13px; background: var(--combo-bg); }
.dsh-combo-frame > .dsh-combo-footer { position: sticky; bottom: 0; z-index: 2; }
.dsh-combo-frame > .dsh-combo-footer [role=status] { display: inline-flex; gap: 7px; align-items: center; }
.dsh-combo-frame > .dsh-combo-footer [role=status]::before { content: ''; width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--combo-muted); }
.dsh-combo-frame > .dsh-combo-footer [data-pending=true]::before { background: var(--combo-brand); }
.dsh-combo-frame > .dsh-combo-footer [data-dsh-combo-notice=error]::before { background: currentColor; }
.dsh-combo-footer [data-dsh-combo-notice=error] { color: var(--dsw-alias-danger-primary, #b43137); }
.dsh-combo-simulator { min-width: 0; background: var(--combo-bg); border: 1px solid var(--combo-border); border-radius: 10px; }
.dsh-combo-simulator .dsh-combo-preview-heading, .dsh-combo-preview-toggle {
  display: flex; align-items: center; gap: 8px; padding: 11px 13px; color: var(--combo-text); font-size: 14px; font-weight: 650;
}
.dsh-combo-simulator .dsh-combo-preview-heading { display: none; }
.dsh-combo-preview-toggle { width: 100%; border: 0; background: transparent; cursor: pointer; }
.dsh-combo-chevron { margin-inline-start: auto; width: 7px; height: 7px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.dsh-combo-preview-toggle[aria-expanded=true] .dsh-combo-chevron { transform: rotate(225deg); }
.dsh-combo-preview-body { padding: 0 12px 12px; }
.dsh-combo-preview-body[data-expanded=false] { display: none; }
.dsh-combo-preview-stage {
  position: relative; isolation: isolate; display: flex; height: 154px; min-width: 0; overflow: hidden;
  border-radius: 7px 7px 0 0; color: #f4f7fb; background-color: #101b29;
  background-image: radial-gradient(#91a9bd2e .8px, transparent .85px),
    radial-gradient(ellipse at 75% 10%, color-mix(in srgb, var(--stage-accent) 12%, transparent), transparent 72%);
  background-size: 12px 12px, 100% 100%;
}
.dsh-combo-preview-meter { display: grid; gap: 6px; justify-items: center; max-width: 100%; font-variant-numeric: tabular-nums; }
.dsh-combo-preview-meter small { color: #e4ebf3; font: 500 16px/1.2 var(--dsw-font-mono, ui-monospace, monospace); }
.dsh-combo-screen-sample { margin: 0; padding: 0; background: transparent; border: 0; overflow: visible; }
.dsh-combo-screen-sample small { color: var(--combo-muted); }
.dsh-combo-preview-caption {
  display: flex; justify-content: space-between; align-items: center; gap: 6px;
  padding: 6px 9px; color: #ccd9e6; background: #192838; border-radius: 0 0 7px 7px; font-size: 11px;
}
.dsh-combo-preview-caption span { display: inline-flex; align-items: center; gap: 5px; }
.dsh-combo-preview-controls { margin-block: 12px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.dsh-combo-preview-controls label { display: grid; gap: 4px; color: var(--combo-muted); font-size: 12px; }
.dsh-combo-preview-controls select { width: 100%; }
.dsh-combo-preview-actions { display: flex; flex-wrap: wrap; gap: 5px; }
.dsh-combo-preview-actions .dsh-combo-button { justify-content: center; flex: 1 1 auto; font-size: 12px; }
.dsh-combo-gear {
  display: flex; align-items: center; justify-content: center; list-style: none; width: 25px; height: 24px;
  color: var(--dsw-alias-label-secondary, #546174); cursor: pointer; border-radius: 5px;
  --combo-brand: var(--dsw-alias-brand-primary, #245dcc);
}
.dsh-combo-gear::-webkit-details-marker { display: none; }
.dsh-combo-gear:hover { background: var(--dsw-alias-bg-module-platform, #edf0f3); }
.dsh-combo-quick {
  position: fixed; z-index: 23; display: flex; flex-direction: column;
  inline-size: min(350px, calc(100vw - 24px)); max-block-size: min(490px, calc(100dvh - 80px));
  border: 1px solid var(--combo-border); border-radius: 12px; background: var(--combo-bg);
  box-shadow: 0 6px 28px #0003; overflow: hidden; pointer-events: auto; user-select: text;
}
.dsh-combo-quick .dsh-combo-nav { flex-direction: row; flex-wrap: wrap; padding: 7px 9px; border-inline-end: 0; border-bottom: 1px solid var(--combo-border); }
.dsh-combo-quick .dsh-combo-fields { overflow: auto; overscroll-behavior: contain; padding: 10px; }
.dsh-combo-quick .dsh-combo-header, .dsh-combo-quick .dsh-combo-footer { padding: 9px 10px; }
@container dsh-combo-settings (min-width: 650px) {
  .dsh-combo-workbench { grid-template-columns: minmax(0, 1fr) clamp(218px, 31%, 340px); }
  .dsh-combo-simulator { grid-column: 2; grid-row: 1; position: sticky; top: 12px; }
  .dsh-combo-simulator .dsh-combo-preview-heading { display: flex; }
  .dsh-combo-preview-toggle { display: none; }
  .dsh-combo-preview-body[data-expanded=false] { display: block; }
  .dsh-combo-fieldset { grid-column: 1; grid-row: 1; }
}
@container combo-fields (min-width: 410px) {
  .dsh-combo-field:has(input[type=range]) { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(90px, .85fr) auto; }
  .dsh-combo-field:has(input[type=range]) > .dsh-combo-value { grid-column: 3; grid-row: 1; min-width: 4ch; text-align: end; }
  .dsh-combo-field:has(input[type=range]) > .dsh-combo-inputs { grid-column: 2; grid-row: 1; }
}
@container dsh-combo-settings (max-width: 520px) {
  .dsh-combo-window .dsh-combo-nav { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 6px; }
  .dsh-combo-window .dsh-combo-nav-item { gap: 4px; padding: 4px 2px; font-size: 12px; line-height: 1.25; }
  .dsh-combo-window .dsh-combo-header, .dsh-combo-window .dsh-combo-footer { padding: 11px; }
  .dsh-combo-workbench { padding: 9px; gap: 9px; }
  .dsh-combo-footer .dsh-combo-actions { margin-inline-start: auto; }
  .dsh-combo-window [data-field=comboMode] button { flex-direction: column; padding: 6px 3px; font-size: 12px; }
}
@container dsh-combo-settings (max-width: 350px) {
  .dsh-combo-window .dsh-combo-nav-item { flex-direction: column; }
  .dsh-combo-master { gap: 5px; }
}
@keyframes dshcombo-recap-pop { from { opacity: 0; translate: 0 6px; } to { opacity: 1; translate: 0 0; } }
@keyframes dshcombo-vignette-pulse { 0%, 100% { opacity: .65; } 50% { opacity: 1; } }
@keyframes dshcombo-rainbow { from { background-position: 0% 50%; } to { background-position: 200% 50%; } }
@keyframes dshcombo-rainbow-hue { from { filter: hue-rotate(0); } to { filter: hue-rotate(360deg); } }
@keyframes dshcombo-slash-beam {
  0% { opacity: 0; transform: rotate(-32deg) translate(-140px, -24px) scaleX(.2); }
  25% { opacity: 1; transform: rotate(-32deg) scaleX(1.15); }
  60% { opacity: .95; transform: rotate(-32deg) translate(40px, 10px); }
  100% { opacity: 0; transform: rotate(-32deg) translate(130px, 24px) scaleX(.1); }
}
@keyframes dshcombo-cross-flash {
  0% { opacity: 0; transform: scale(.2); }
  25% { opacity: 1; transform: scale(1.4) rotate(45deg); }
  100% { opacity: 0; transform: scale(.1) rotate(90deg); }
}
@keyframes dshcombo-aura-pulse {
  0% { opacity: 0; transform: scale(.4); }
  30% { opacity: .95; transform: scale(1.35); }
  70% { opacity: .8; transform: scale(1.2); }
  100% { opacity: 0; transform: scale(1.5); }
}
@keyframes dshcombo-glitch-slice {
  0%, 100% { opacity: 0; transform: translateX(0); }
  20% { opacity: .95; transform: translateX(-14px); }
  45% { opacity: .9; transform: translateX(12px); }
  75% { opacity: .7; transform: translateX(-6px); }
}
`

    const SETTINGS_SECTIONS = [
      ['basic', 'rules', 'basic'],
      ['appearance', 'appearance', 'appearance'],
      ['effects', 'effects', 'effects'],
      ['sound', 'sound', 'sound'],
    ]

    function SettingsNav({ active, setActive, translate, quick = false }) {
      return h('nav', { className: 'dsh-combo-nav', 'aria-label': settingsText(translate, 'categories') },
        SETTINGS_SECTIONS.filter(([id]) => !quick || id !== 'basic').map(([id, label, icon]) => h('button', {
          key: id, type: 'button', 'data-section': id, 'aria-current': active === id ? 'page' : undefined,
          className: `dsh-combo-nav-item${active === id ? ' active' : ''}`,
          onClick: () => setActive(id),
        }, glyphLabel(icon, settingsText(translate, label)))))
    }

    function ComboColorControl({ value, label, change, translate }) {
      const [input, setInput] = useState(value)
      useEffect(() => setInput(value), [value])
      const hex = input.trim()
      const invalid = hex !== '' && !/^#[\da-f]{6}$/i.test(hex)
      return h('div', { className: 'dsh-combo-inputs' },
        h('input', { type: 'color', value: value || '#38bdf8', 'aria-label': label,
          onChange: (event) => { setInput(event.target.value); change(event.target.value) } }),
        h('input', { type: 'text', value: input, placeholder: '#38BDF8', maxLength: 7,
          'aria-label': `${label} (${settingsText(translate, 'colorValue')})`, 'aria-invalid': invalid,
          onChange: (event) => {
            const next = event.target.value
            setInput(next)
            if (next === '' || /^#[\da-f]{6}$/i.test(next)) change(next)
          },
        }),
        h('button', { type: 'button', className: 'dsh-combo-button quiet',
          'aria-label': `${label}: ${settingsText(translate, 'automatic')}`,
          onClick: () => { setInput(''); change('') } },
          settingsText(translate, 'automatic')),
        invalid && h('small', null, settingsText(translate, 'badColor')))
    }

    function auditionConfig(config, score = Math.max(1, config.soundFrom)) {
      playBlip(score, tierOf(score).id, config.soundVolume, true, config.soundTheme)
    }

    function SettingsFields({ active, config, update, translate, quick = false }) {
      const label = (key) => settingsText(translate, key)
      const row = (key, control, { title = key, hint, result, as = 'div' } = {}) =>
        h(as, { key, className: 'dsh-combo-field', 'data-field': key },
          h('div', null, h('strong', null, label(title)), hint && h('small', null, label(hint))),
          result && h('span', { className: 'dsh-combo-value', 'aria-hidden': 'true' }, result),
          control)
      const group = (title, ...fields) => h('section', { key: title, className: 'dsh-combo-group' }, h('h3', null, label(title)), fields)
      const detail = (title, ...fields) => quick ? fields : h('details', { key: title, className: 'dsh-combo-detail' },
        h('summary', null, label(title)), fields)
      const setting = (key, title = key) => ({ 'data-dsh-combo-setting': key, 'aria-label': label(title) })
      const toggle = (key, title = key) => row(key, h('input', {
        ...setting(key, title), type: 'checkbox', role: 'switch', checked: config[key],
        onChange: (event) => update(key, event.target.checked),
      }), { title, as: 'label' })
      const range = (key, { step = 1, unit = '', hint, disabled = false } = {}) => {
        const [min, max] = CUSTOM_RANGES[key]
        const value = config[key]
        let result = `${value}${unit}`
        if (key === 'particleCount' && value === 0) result = label('automatic')
        if (key.endsWith('Ms')) result = `${value / 1000} s`
        if (key === 'expireMs' && value === 0) result = label('turnOnly')
        if (key === 'soundVolume') result = `${Math.round(value * 100)}%`
        return row(key, h('div', { className: 'dsh-combo-inputs' },
          h('input', { ...setting(key), type: 'range', min, max, step, value, disabled,
            'aria-valuetext': result, onChange: (event) => update(key, Number(event.target.value)) })),
        { result, hint })
      }
      const select = (key, options, prefix) => row(key, h('div', { className: 'dsh-combo-inputs' },
        h('select', { ...setting(key), value: config[key], onChange: (event) => update(key, event.target.value) },
          options.map((option) => h('option', { key: option, value: option }, label(prefix + option)))),
        key === 'soundTheme' && h('button', {
          type: 'button', className: 'dsh-combo-button', 'data-dsh-combo-setting': 'soundPreview',
          onClick: () => auditionConfig(config),
        }, glyphLabel('play', label('audition'), 13))))
      const choices = (key, options, prefix) => row(key,
        h('div', { ...setting(key), className: `dsh-combo-choices${key === 'position' ? ' dsh-combo-corners' : ''}`, role: 'group' },
          options.map((option) => h('button', {
            key: option, type: 'button', className: 'dsh-combo-option', 'aria-pressed': config[key] === option,
            onClick: () => update(key, option),
          }, key === 'colorTheme' ? [
            h('span', { key: 'swatch', className: 'dsh-combo-swatch', 'aria-hidden': true },
              COLOR_THEMES[option].stops.map(({ color }) => h('i', { key: color, style: { background: color } }))),
            h('span', { key: 'name' }, label(prefix + option)),
          ] : glyphLabel(option, label(prefix + option), 15)))))
      const color = (key) => row(key, h(ComboColorControl, { value: config[key], label: label(key), translate,
        change: (value) => update(key, value) }))
      let fields
      switch (active) {
        case 'basic':
          fields = [
            group('scoring', choices('comboMode', Object.keys(COMBO_MODES), 'mode.'),
              toggle('includeSubagents'),
              range('tokensPerCombo', { disabled: config.comboMode === 'tools' }),
              row('excludeTools', h('div', { className: 'dsh-combo-inputs' }, h('input', {
                ...setting('excludeTools'), type: 'text', placeholder: 'read, grep',
                value: Array.isArray(config.excludeTools) ? config.excludeTools.join(', ') : config.excludeTools,
                onChange: (event) => update('excludeTools', event.target.value),
              })), { hint: 'excludeHint' })),
            group('timing', range('timerMs', { step: 1000, hint: 'timerHint' }),
              range('expireMs', { step: 1000, hint: 'expireHint' }),
              h('div', { key: 'idle-presets', className: 'dsh-combo-field dsh-combo-choices',
                role: 'group', 'aria-label': label('expireMs') },
              [0, 5000, 10000, 30000, 60000, 300000].map((duration) => h('button', {
                key: duration, type: 'button', className: 'dsh-combo-option',
                'data-idle-preset': duration, 'aria-pressed': config.expireMs === duration,
                onClick: () => update('expireMs', duration),
              }, duration === 0 ? label('turnOnly') : duration < 60000 ? `${duration / 1000} s` : `${duration / 60000} min`))),
              range('pinPromptMs', { step: 500, hint: 'pinHint' })),
          ]
          break
        case 'effects':
          fields = [
            group('motion', choices('preset', Object.keys(PRESETS), 'ui.presets.'), select('animation', ['off', 'normal', 'strong'], 'animation.'),
              range('powerThreshold'), range('effectFrequency')),
            group('particles', toggle('particles', 'particlesOn'), toggle('shake'),
              detail('fineTune', range('particleCount'), range('particleSize', { unit: ' px' }),
                range('particleSpread', { step: .05, unit: '×' }), range('effectDurationMs', { step: 20 }),
                range('shakeIntensity', { step: .5, unit: ' px' }))),
            group('extras', toggle('screenVignette'), toggle('recapCard'), toggle('showMilestones'), toggle('showCrit')),
          ]
          break
        case 'sound':
          fields = [group('soundDesign', toggle('sound', 'soundOn'), select('soundTheme', Object.keys(SOUND_THEMES), 'ui.sounds.'),
            range('soundVolume', { step: .01 }), range('soundFrom'))]
          break
        default:
          fields = [
            group('placement', choices('position', ['top-left', 'top-right', 'bottom-left', 'bottom-right'], 'corner.'), range('scale', { step: .05, unit: '×' }),
              detail('offsets', range('offsetX', { unit: ' px' }), range('offsetY', { unit: ' px' }))),
            group('colors', (quick ? select : choices)('colorTheme', Object.keys(COLOR_THEMES), 'ui.themes.'), color('accentColor'), color('numberColor'),
              range('glow', { step: .05, unit: '×' }), toggle('showTimer'), range('barHeight', { unit: ' px' }),
              toggle('showToolName'), toggle('showGain')),
          ]
      }
      return h('div', { className: 'dsh-combo-fields', 'data-dsh-combo-pane': active, 'aria-label': label(quick ? 'quick' : 'title') }, fields)
    }

    function AppearanceSettings({ config, customize, onReset, onPreview, side, translate, openFullSettings, open, setOpen }) {
      const [active, setActive] = useState('appearance')
      const detailsRef = useRef(null)
      const summaryRef = useRef(null)
      const label = (key) => settingsText(translate, key)
      const close = () => {
        if (detailsRef.current) detailsRef.current.open = false
        setOpen(false)
        summaryRef.current?.focus()
      }
      return h('details', { 'data-dsh-combo-settings': '', ref: detailsRef, open, style: { pointerEvents: 'auto' },
        onToggle: (event) => setOpen(event.currentTarget.open),
        onKeyDown: (event) => { if (open && event.key === 'Escape') { event.stopPropagation(); close() } },
      },
      h('summary', { ref: summaryRef, className: 'dsh-combo-gear', title: label('quick'), 'aria-label': label('quick') },
        h(ComboGlyph, { name: 'advanced', size: 16 })),
      open && h('div', {
        className: 'dsh-combo-surface dsh-combo-quick', 'data-dsh-combo-settings-panel': '',
        style: { [side.right ? 'right' : 'left']: '12px',
          [side.top ? 'top' : 'bottom']: side.top ? 'calc(var(--dsh-frame-top-clearance, 48px) + 16px)' : '16px' },
      },
      h('div', { className: 'dsh-combo-header' },
        h('div', null, h('h2', null, label('quick')), h('p', null, label('local'))),
        h('button', { type: 'button', className: 'dsh-combo-button quiet', onClick: close }, label('ui.buttons.close'))),
      h(SettingsNav, { active, setActive, translate, quick: true }),
      h(SettingsFields, { key: active, active, config, update: customize, translate, quick: true }),
      h('div', { className: 'dsh-combo-footer' },
        h('button', { type: 'button', className: 'dsh-combo-button quiet', onClick: onReset }, label('localReset')),
        h('button', { type: 'button', className: 'dsh-combo-button', 'data-dsh-combo-setting': 'previewHud', onClick: onPreview },
          glyphLabel('play', label('preview'), 13)),
        openFullSettings && h('button', { type: 'button', className: 'dsh-combo-button', onClick: () => { close(); openFullSettings() } }, label('openFull')))))
    }

    /** Multi-theme particle burst supporting fundamentally distinct visual presets. */
    function ParticleBurst({ tier, preset, config, id, top, right }) {
      const effect = (preset === 'flames' || preset === 'aurora') ? 'aura'
        : (preset === 'rift' || preset === 'electric') ? 'slash'
        : (preset === 'cyber') ? 'glitch'
        : (preset === 'supernova') ? 'ripple'
        : preset

      const isRainbow = tier.id === 'rainbow' || tier.rainbow === true
      const RAINBOW_PALETTE = ['#ff0055', '#ff5500', '#ffbb00', '#00e676', '#00e5ff', '#2979ff', '#d500f9']

      const count = config.particleCount > 0
        ? Math.round(config.particleCount)
        : isRainbow ? 24 : tier.id === 'blaze' ? 20 : tier.id === 'hot' ? 17 : tier.id === 'warm' ? 13 : 10
      const reach = config.particleSpread * (isRainbow ? 124 : tier.id === 'blaze' ? 112 : tier.id === 'hot' ? 92 : tier.id === 'warm' ? 76 : 60)
      const sparks = []

      for (let index = 0; index < count; index += 1) {
        const seed = (index * 37 + id * 17) % 101
        const rad = seed * 3.6 * Math.PI / 180
        const distance = reach * (0.5 + ((index * 13 + id * 7) % 51) / 100)
        let x = 0
        let y = 0
        let w = config.particleSize * (0.75 + (index % 3) * 0.25)
        let h_px = w
        let radius = '0px'
        let bg = isRainbow
          ? (index % 4 === 0 ? '#ffffff' : RAINBOW_PALETTE[index % RAINBOW_PALETTE.length])
          : (index % 3 === 0 ? '#f5fff0' : index % 3 === 1 ? tier.accent : tier.spark)
        let shadow = isRainbow
          ? `0 0 10px ${RAINBOW_PALETTE[index % RAINBOW_PALETTE.length]}`
          : `0 0 7px ${tier.halo}`
        let anim = 'spark'

        if (effect === 'fireworks') {
          x = Math.cos(rad) * distance * (right ? 1 : -1)
          y = Math.sin(rad) * distance * (top ? 1 : -1)
          radius = '50%'
          anim = 'fireworks'
        } else if (effect === 'slash') {
          const slashAngle = (-32 + (seed - 50) * 0.4) * Math.PI / 180
          x = Math.cos(slashAngle) * distance * 1.25 * (right ? 1 : -1)
          y = Math.sin(slashAngle) * distance * 1.25
          w = Math.max(2, config.particleSize * 0.5)
          h_px = config.particleSize * 3.5
          radius = '1px'
          bg = isRainbow
            ? (index % 3 === 0 ? '#ffffff' : RAINBOW_PALETTE[index % RAINBOW_PALETTE.length])
            : (index % 3 === 0 ? '#ffffff' : tier.accent)
          shadow = isRainbow
            ? `0 0 10px #ffffff, 0 0 18px ${RAINBOW_PALETTE[index % RAINBOW_PALETTE.length]}`
            : `0 0 10px #ffffff, 0 0 16px ${tier.accent}`
          anim = 'rift'
        } else if (effect === 'aura') {
          x = (seed - 50) * 0.75
          y = -distance * 1.3
          w = config.particleSize * (0.8 + (index % 3) * 0.3)
          h_px = w * 2.8
          radius = '50% 50% 20% 20%'
          bg = isRainbow
            ? (index % 3 === 0 ? '#ffffff' : RAINBOW_PALETTE[index % RAINBOW_PALETTE.length])
            : (index % 3 === 0 ? '#ffffff' : tier.accent)
          shadow = isRainbow
            ? `0 0 12px ${RAINBOW_PALETTE[index % RAINBOW_PALETTE.length]}`
            : `0 0 12px ${tier.halo}`
          anim = 'flames'
        } else if (effect === 'glitch') {
          x = ((seed % 10) - 5) * 14 * (right ? 1 : -1)
          y = ((seed % 7) - 3) * 12 * (top ? 1 : -1)
          w = config.particleSize * 2.5
          h_px = Math.max(2, config.particleSize * 0.6)
          radius = '0px'
          bg = isRainbow
            ? RAINBOW_PALETTE[index % RAINBOW_PALETTE.length]
            : (index % 3 === 0 ? '#00f0ff' : index % 3 === 1 ? '#ff007f' : tier.accent)
          shadow = isRainbow
            ? `0 0 10px ${RAINBOW_PALETTE[index % RAINBOW_PALETTE.length]}`
            : `0 0 8px ${tier.accent}`
          anim = 'rift'
        } else {
          const angle = (-155 + seed * 1.15) * Math.PI / 180
          x = Math.cos(angle) * distance * (right ? 1 : -1)
          y = Math.sin(angle) * distance * (top ? 1 : -1)
          anim = 'spark'
        }

        sparks.push(h('span', {
          key: index,
          style: {
            position: 'absolute',
            left: '50%',
            top: top ? '16px' : '70%',
            width: `${w.toFixed(1)}px`,
            height: `${h_px.toFixed(1)}px`,
            borderRadius: radius,
            background: bg,
            boxShadow: shadow,
            '--dsh-combo-spin': `${seed * 3.6}deg`,
            '--dsh-combo-x': `${x.toFixed(1)}px`,
            '--dsh-combo-y': `${y.toFixed(1)}px`,
            '--dsh-combo-fall': `${(y + 34).toFixed(1)}px`,
            opacity: 0,
            animation: `dshcombo-${anim}-${id % MOTION_RING} ${config.effectDurationMs}ms ease-out ${(index % 4) * 14}ms both`,
          },
        }))
      }

      return h('div', {
        'data-dsh-combo-burst': '',
        'data-dsh-combo-effect': preset,
        'aria-hidden': 'true',
        style: {
          position: 'absolute',
          inset: 0,
          overflow: 'visible',
          pointerEvents: 'none',
          zIndex: 0,
        },
      },
        // 1. Slash: High-speed angled laser blade incision + cross star flash
        (effect === 'slash' || preset === 'rift') && h(React.Fragment, null,
          h('span', {
            style: {
              position: 'absolute', left: '50%', top: '50%', width: '240px', height: '4px',
              marginLeft: '-120px', marginTop: '-2px', borderRadius: '999px',
              background: isRainbow
                ? 'linear-gradient(90deg, transparent 0%, #ffffff 30%, #ff007f 50%, #00e5ff 70%, transparent 100%)'
                : `linear-gradient(90deg, transparent 0%, #ffffff 40%, ${tier.accent} 65%, transparent 100%)`,
              boxShadow: isRainbow ? '0 0 16px #ff007f, 0 0 32px #00e5ff' : `0 0 14px #ffffff, 0 0 28px ${tier.accent}`,
              transformOrigin: 'center center',
              animation: `dshcombo-slash-beam ${config.effectDurationMs}ms cubic-bezier(0.16, 1, 0.3, 1) both`,
            },
          }),
          h('span', {
            style: {
              position: 'absolute', left: '50%', top: '50%', width: '56px', height: '56px',
              marginLeft: '-28px', marginTop: '-28px', borderRadius: '50%',
              background: isRainbow
                ? 'radial-gradient(circle, #ffffff 15%, #ff007f 40%, #00e5ff 70%, transparent 85%)'
                : `radial-gradient(circle, #ffffff 15%, ${tier.accent} 55%, transparent 75%)`,
              boxShadow: isRainbow ? '0 0 26px #00e5ff' : `0 0 24px ${tier.accent}`,
              animation: `dshcombo-cross-flash ${config.effectDurationMs}ms ease-out both`,
            },
          }),
        ),

        // 2. Aura: Expanding billowing plasma energy core
        (effect === 'aura' || preset === 'flames') && h('span', {
          style: {
            position: 'absolute', left: '50%', top: '50%', width: '160px', height: '110px',
            marginLeft: '-80px', marginTop: '-55px', borderRadius: '50% 50% 30% 30%',
            background: isRainbow
              ? 'radial-gradient(ellipse at 50% 75%, #ff007f 0%, #00e5ff 40%, #ffbb00 70%, transparent 85%)'
              : `radial-gradient(ellipse at 50% 75%, ${tier.accent} 0%, ${tier.halo} 60%, transparent 85%)`,
            filter: 'blur(10px)',
            animation: `dshcombo-aura-pulse ${config.effectDurationMs}ms ease-out both`,
          },
        }),

        // 3. Glitch: RGB chromatic shift shadows + scanline tears
        effect === 'glitch' && h(React.Fragment, null,
          h('span', {
            style: {
              position: 'absolute', left: '-10%', top: '30%', width: '120%', height: '3px',
              background: '#00f0ff', boxShadow: '0 0 10px #00f0ff',
              animation: `dshcombo-glitch-slice ${config.effectDurationMs}ms steps(4) both`,
            },
          }),
          h('span', {
            style: {
              position: 'absolute', left: '-5%', top: '65%', width: '110%', height: '2px',
              background: '#ff007f', boxShadow: '0 0 8px #ff007f',
              animation: `dshcombo-glitch-slice ${config.effectDurationMs}ms steps(3) 30ms both`,
            },
          }),
        ),

        sparks)
    }

    const PREVIEW_SCORE = 24

    function ComboMiniSimulator({ config, translate }) {
      const [score, setScore] = useState(PREVIEW_SCORE)
      const [start, setStart] = useState(PREVIEW_SCORE)
      const [expanded, setExpanded] = useState(false)
      const [screen, setScreen] = useState(null)
      const screenRef = useRef(null)
      useEffect(() => {
        if (!screen) return undefined
        screenRef.current?.showPopover?.()
        const timeout = setTimeout(() => setScreen(null), 3500)
        return () => clearTimeout(timeout)
      }, [screen])
      const [sample, setSample] = useState('ui.output')
      const [hit, setHit] = useState(0)
      const label = (key) => settingsText(translate, key)
      const side = PLACEMENT[config.position]
      const reduced = useReducedMotion()
      const motion = config.animation !== 'off' && !reduced
      const tier = paintedTier(score, config)
      const countdown = config.expireMs || config.timerMs
      const showBurst = hit > 0 && score >= config.powerThreshold && score % config.effectFrequency === 0
      const play = () => {
        const next = score + 1
        setScore(next)
        setHit((current) => current + 1)
        if (config.sound && next >= config.soundFrom) auditionConfig(config, next)
      }
      const sampleTitle = sample.includes('.') ? label(sample) : sample

      return h('aside', { className: 'dsh-combo-simulator' },
        h('h3', { className: 'dsh-combo-preview-heading' }, glyphLabel('display', label('preview'), 17)),
        h('button', { type: 'button', className: 'dsh-combo-preview-toggle', 'aria-expanded': expanded,
          onClick: () => setExpanded(!expanded) }, glyphLabel('display', label('preview'), 17),
          h('span', { className: 'dsh-combo-chevron', 'aria-hidden': true })),
        h('div', { className: 'dsh-combo-preview-body', 'data-expanded': expanded },
          h('div', { className: 'dsh-combo-preview-stage',
            role: 'img', 'aria-label': `${formatComboNumber(score)}×${config.showToolName ? ' · ' + sampleTitle : ''}`,
            style: { justifyContent: side.right ? 'flex-end' : 'flex-start', alignItems: side.top ? 'flex-start' : 'flex-end',
              paddingInline: `${14 + config.offsetX / 12}px`, paddingBlock: `${14 + config.offsetY / 18}px`,
              '--stage-accent': tier.accent },
          },
            h('div', { className: 'dsh-combo-preview-meter', style: { zoom: config.scale * .65 } },
              h(HudMeter, { paint: config, tier, shown: score, side, pop: hit, paintMotion: motion, timerDuration: countdown,
                timerStart: hit, running: hit > 0 && !reduced, burstId: showBurst ? hit : null }),
              config.showToolName && h('small', null, sampleTitle))),
          h('div', { className: 'dsh-combo-preview-caption' },
            h('span', null, glyphLabel(config.preset, label('ui.presets.' + config.preset), 13)),
            h('span', null, label('corner.' + config.position))),
          h('div', { className: 'dsh-combo-preview-controls' },
            h('label', null, label('sampleStart'),
              h('select', { value: start, onChange: (event) => {
                const next = Number(event.target.value)
                setStart(next)
                setScore(next)
                setHit(0)
              } }, [1, 10, PREVIEW_SCORE, 50, 100, 200, 300, 500, 1_000_000].map((count) =>
                h('option', { key: count, value: count }, `${formatComboNumber(count)}×`)))),
            h('label', null, label('sampleSource'),
              h('select', { value: sample, onChange: (event) => setSample(event.target.value) },
                ['ui.output', 'ui.thinking', 'bash', 'edit'].map((source) => h('option', { key: source, value: source },
                  source.includes('.') ? label(source) : source))))),
          h('div', { className: 'dsh-combo-preview-actions' },
            h('button', { type: 'button', className: 'dsh-combo-button', onClick: play }, glyphLabel('play', label('sample'), 14)),
            h('button', { type: 'button', className: 'dsh-combo-button quiet', 'data-dsh-combo-setting': 'previewHud',
              onClick: () => {
                if (previewTriggerListeners.size) triggerGlobalPreview({ combo: score, tool: sampleTitle, config })
                else setScreen({ score, sampleTitle, config, at: Date.now() })
              } }, glyphLabel('display', label('previewHud'), 14)))),
        screen && h(SettingsScreenPreview, { key: screen.at, screen, screenRef, reduced, translate }))
    }

    // Some plugin-manager routes have no shell overlay. The top layer keeps the
    // sample at the viewport corner even inside the scrollable settings panel.
    function SettingsScreenPreview({ screen, screenRef, reduced, translate }) {
      const { config, score, sampleTitle, at } = screen
      const tier = paintedTier(score, config)
      const side = PLACEMENT[config.position]
      const motion = config.animation !== 'off' && !reduced
      return h('div', { ref: screenRef, popover: 'manual', role: 'status', className: 'dsh-combo-screen-sample',
        'aria-label': `${score} ${settingsText(translate, 'comboCount')}`, style: hudPosition(config, score, side) },
        config.screenVignette && h(ScreenVignette, { tier, streak: score, motion }),
        h('div', { style: { zoom: config.scale } },
          h(HudMeter, { paint: config, tier, shown: score, side, pop: at, paintMotion: motion, timerStart: at,
            timerDuration: config.expireMs || config.timerMs, burstId: score >= config.powerThreshold ? at : null })),
        config.showToolName && h('small', null, sampleTitle))
    }

    function ComboSettingsPage({ form, t: translate, view }) {
      const formSource = useMemo(() => ({
        subscribe: (listener) => form.subscribe(listener),
        getSnapshot: () => form.getSnapshot(),
      }), [form])
      const snapshot = useSyncExternalStore(formSource.subscribe, formSource.getSnapshot, formSource.getSnapshot)
      const [active, setActive] = useState('basic')
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const writePending = useRef(false)
      const label = (key) => settingsText(translate, key)

      if (view === 'summary') return h('p', { className: 'dsh-combo-hint' }, label('summary'))
      if (snapshot.status !== 'ready') {
        return h('p', { role: 'status' }, label(snapshot.status === 'unavailable' ? 'unavailable' : 'loading'))
      }

      const writable = snapshot.writable !== false
      const accepted = pageConfig(snapshot.value)
      const inherited = pageConfig(snapshot.base)
      const baseline = draft?.reset ? inherited : accepted
      const config = { ...baseline, ...draft?.fields }
      const update = (key, value) => {
        setNotice(null)
        setDraft((prior) => {
          const fields = { ...prior?.fields }
          if (Object.is(value, baseline[key]) || (key === 'excludeTools' && value === baseline[key].join(', '))) delete fields[key]
          else fields[key] = value
          if (!prior?.reset && Object.keys(fields).length === 0) return null
          return { revision: prior?.revision ?? snapshot.revision, fields, reset: prior?.reset ?? false }
        })
      }

      const save = async () => {
        if (writePending.current || !writable || draft === null) return
        writePending.current = true
        setBusy(true)
        setNotice(null)
        const keys = draft.reset ? Object.keys(CONFIG_DEFAULTS) : Object.keys(draft.fields)
        const operations = []
        for (const key of keys) {
          if (Object.hasOwn(draft.fields, key)) {
            const value = key === 'excludeTools' ? cleanToolNames(draft.fields[key]) : draft.fields[key]
            operations.push({ op: 'set', path: [key], value })
          } else if (snapshot.user && Object.hasOwn(snapshot.user, key)) {
            operations.push({ op: 'unset', path: [key] })
          }
        }
        try {
          if (operations.length > 0 && !(await form.mutate(operations, draft.revision))) {
            const revision = form.getSnapshot().revision
            setNotice(revision === draft.revision ? 'refused' : 'conflict')
            setDraft({ ...draft, revision })
            return
          }
          clearAppearanceKeys(keys)
          setDraft(null)
          setNotice('saved')
        } catch {
          setNotice('refused')
        } finally {
          writePending.current = false
          setBusy(false)
        }
      }

      const feedbackKey = busy ? 'saving' : notice ?? (!writable ? 'readOnly' : draft?.reset ? 'restoring' : draft ? 'pendingCount' : 'profile')
      const feedback = label(feedbackKey).replace('{count}', String(Object.keys(draft?.fields ?? {}).length))
      const outcome = notice === 'saved' ? 'ok' : notice ? 'error' : undefined
      return h('div', { className: 'dsh-combo-window dsh-combo-surface', 'data-dsh-combo-config': '', 'aria-busy': busy },
        h(ComboStyles),
        h('div', { className: 'dsh-combo-frame' },
          h('header', { className: 'dsh-combo-header' },
            h('div', { className: 'dsh-combo-heading' },
              h('span', { className: 'dsh-combo-mark' }, h(ComboGlyph, { name: 'hybrid', size: 23 })),
              h('div', null, h('h2', null, label('title')), h('p', null, label('profileScope')))),
            h('label', { className: 'dsh-combo-master' }, label('enabled'),
              h('input', { type: 'checkbox', role: 'switch', checked: config.enabled, disabled: busy || !writable,
                'data-dsh-combo-setting': 'enabled', onChange: (event) => update('enabled', event.target.checked) }))),
          h('div', { className: 'dsh-combo-layout' },
            h(SettingsNav, { active, setActive, translate }),
            h('div', { className: 'dsh-combo-workbench' },
              h(ComboMiniSimulator, { config, translate }),
              h('fieldset', { className: 'dsh-combo-fieldset', disabled: busy || !writable },
                h(SettingsFields, { key: active, active, config, update, translate })))),
          h('footer', { className: 'dsh-combo-footer' },
            h('span', { className: 'dsh-combo-hint', role: 'status', 'data-dsh-combo-notice': outcome,
              'data-pending': draft !== null }, feedback),
            h('div', { className: 'dsh-combo-actions' },
              h('button', { type: 'button', className: 'dsh-combo-button quiet', disabled: busy || !writable,
                'data-dsh-combo-setting': 'resetAll',
                onClick: () => { setNotice(null); setDraft({ revision: snapshot.revision, fields: {}, reset: true }) },
              }, label('restore')),
              draft !== null && h('button', { type: 'button', className: 'dsh-combo-button', disabled: busy,
                'data-dsh-combo-setting': 'discard',
                onClick: () => { setNotice(null); setDraft(null) },
              }, label('discard')),
              h('button', { type: 'button', className: 'dsh-combo-button primary', disabled: busy || draft === null || !writable,
                'data-dsh-combo-setting': 'save', onClick: save,
              }, label('save'))))))
    }

    function useReducedMotion() {
      const [reduced, setReduced] = useState(() => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
      useEffect(() => {
        const media = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
        if (!media) return undefined
        const sync = () => setReduced(media.matches)
        media.addEventListener('change', sync)
        return () => media.removeEventListener('change', sync)
      }, [])
      return reduced
    }

    /**
     * Component-local keyframes, rendered as elements so unmounting this plugin
     * removes them with no document-level cleanup. Names cycle through a bounded
     * ring, which keeps this sheet fixed no matter how long a combo runs.
     */
    function ComboStyles() {
      const frames = useMemo(() => {
        const list = ['@keyframes dshcombo-countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}']
        for (let index = 0; index < MOTION_RING; index += 1) {
          list.push(`@keyframes dshcombo-pop-${index}{0%{transform:scale(var(--dsh-combo-pop-scale,1.2))}42%{transform:scale(.97)}100%{transform:scale(1)}}`)
          list.push(`@keyframes dshcombo-pop-strong-${index}{0%{transform:scale(1.38) rotate(-3deg)}40%{transform:scale(.94) rotate(1deg)}72%{transform:scale(1.05)}100%{transform:scale(1)}}`)
          list.push(`@keyframes dshcombo-shake-${index}{0%,100%{translate:0 0}20%{translate:calc(-1 * var(--dsh-combo-shake,3px)) 1px}40%{translate:var(--dsh-combo-shake,3px) -1px}60%{translate:calc(-.66 * var(--dsh-combo-shake,3px)) 0}80%{translate:calc(.33 * var(--dsh-combo-shake,3px)) 0}}`)
          list.push(`@keyframes dshcombo-float-${index}{0%{transform:translateY(4px);opacity:0}15%{opacity:1}65%{opacity:1}100%{transform:translateY(-14px);opacity:0}}`)
          list.push(`@keyframes dshcombo-spark-${index}{0%{opacity:0;transform:translate(0,0) scale(.5)}8%{opacity:1}60%{opacity:.85;transform:translate(var(--dsh-combo-x),var(--dsh-combo-y)) scale(1)}100%{opacity:0;transform:translate(var(--dsh-combo-x),var(--dsh-combo-fall)) scale(.3)}}`)
          list.push(`@keyframes dshcombo-flames-${index}{0%{opacity:0;transform:translate(0,0) scale(.5)}12%{opacity:1}55%{opacity:.9}100%{opacity:0;transform:translate(var(--dsh-combo-x),var(--dsh-combo-y)) scale(.15) rotate(-20deg)}}`)
          list.push(`@keyframes dshcombo-fireworks-${index}{0%{opacity:1;transform:translate(0,0) scale(.4)}45%{opacity:1;transform:translate(var(--dsh-combo-x),var(--dsh-combo-y)) scale(1)}100%{opacity:0;transform:translate(var(--dsh-combo-x),var(--dsh-combo-fall)) scale(.15)}}`)
          list.push(`@keyframes dshcombo-rift-${index}{0%{opacity:0;transform:translate(0,0) rotate(0)}15%{opacity:1}100%{opacity:0;transform:translate(var(--dsh-combo-x),var(--dsh-combo-y)) rotate(var(--dsh-combo-spin)) scale(.1)}}`)
          list.push(`@keyframes dshcombo-portal-${index}{0%{opacity:0;transform:scale(.25) rotate(-20deg)}25%{opacity:.9}100%{opacity:0;transform:scale(1.5) rotate(15deg)}}`)
        }
        list.push('[data-dsh-combo-preset-select]:focus-visible{outline:2px solid currentColor;outline-offset:2px}')
        list.push('[data-dsh-combo-preset-select] option{background:var(--dsw-alias-bg-base,#202124);color:var(--dsw-alias-label-primary,#eee)}')
        list.push('[data-dsh-combo-pin]:hover{opacity:1!important}')
        list.push('[data-dsh-combo-pin]:focus-visible{opacity:1!important;outline:2px solid currentColor;outline-offset:3px}')
        list.push('@media(max-width:480px){:is([data-dsh-combo],.dsh-combo-screen-sample) [data-dsh-combo-badge]{zoom:.8}}')
        list.push('@media (prefers-reduced-motion:reduce){[data-dsh-combo],[data-dsh-combo] *:not([data-dsh-combo-bar]){animation:none!important;transition:none!important}[data-dsh-combo-burst]{display:none!important}[data-dsh-combo-vignette]{animation:none!important;transition:none!important}}')
        return list.join('')
      }, [])
      return h('style', { 'data-dsh-combo-style': '' }, frames + CONFIG_PAGE_CSS)
    }

    function ScreenVignette({ tier, streak, motion }) {
      if (streak < 10) return null
      if (tier.id === 'rainbow' || tier.rainbow) {
        return h('div', {
          'data-dsh-combo-vignette': '',
          'aria-hidden': 'true',
          style: {
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            zIndex: 9999,
            background: 'radial-gradient(ellipse 90% 82% at 50% 50%, rgba(0,0,0,0) 65%, rgba(255,0,128,0.06) 82%, rgba(0,229,255,0.12) 100%)',
            boxShadow: 'inset 0 0 140px rgba(255,0,128,0.22), inset 0 0 40px rgba(0,229,255,0.28)',
            animation: motion ? 'dshcombo-vignette-pulse 5s ease-in-out infinite, dshcombo-rainbow-hue 8s linear infinite' : 'none',
            transition: 'background 600ms ease, box-shadow 600ms ease, opacity 600ms ease',
          },
        })
      }
      const baseColor = tier.accent || '#10b981'
      let r = 16, g = 185, b = 129
      if (typeof baseColor === 'string' && baseColor.startsWith('#')) {
        const clean = baseColor.slice(1).trim()
        if (clean.length === 6) {
          const pr = parseInt(clean.slice(0, 2), 16)
          const pg = parseInt(clean.slice(2, 4), 16)
          const pb = parseInt(clean.slice(4, 6), 16)
          if (!Number.isNaN(pr) && !Number.isNaN(pg) && !Number.isNaN(pb)) {
            r = pr; g = pg; b = pb
          }
        } else if (clean.length === 3) {
          const pr = parseInt(clean[0] + clean[0], 16)
          const pg = parseInt(clean[1] + clean[1], 16)
          const pb = parseInt(clean[2] + clean[2], 16)
          if (!Number.isNaN(pr) && !Number.isNaN(pg) && !Number.isNaN(pb)) {
            r = pr; g = pg; b = pb
          }
        }
      }
      const alpha = Math.min(0.22, Math.max(0.08, 0.08 + (streak - 10) * 0.003))
      const innerColor = `rgba(${r}, ${g}, ${b}, 0)`
      const midColor = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.4).toFixed(3)})`
      const edgeColor = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`
      const outerBorder = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.65).toFixed(3)})`

      return h('div', {
        'data-dsh-combo-vignette': '',
        'aria-hidden': 'true',
        style: {
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 9999,
          background: `radial-gradient(ellipse 90% 82% at 50% 50%, ${innerColor} 68%, ${midColor} 88%, ${edgeColor} 100%)`,
          boxShadow: `inset 0 0 140px ${outerBorder}, inset 0 0 40px ${midColor}`,
          animation: motion ? 'dshcombo-vignette-pulse 5s ease-in-out infinite' : 'none',
          transition: 'background 600ms ease, box-shadow 600ms ease, opacity 600ms ease',
        },
      })
    }

    function ComboRoot(props) {
      return h(React.Fragment, null, h(ComboStyles), h(ComboHud, props))
    }

    return {
      name: 'dsh-combo',
      /**
       * Cordis SERVICE names this plugin waits for inside the client runtime —
       * deliberately not package names. `dsh.client.inject` in package.json is
       * the separate package-level ordering declaration; declaring a package
       * here makes the entry wait for a service that never exists, and the boot
       * reports it as pending forever.
       */
      inject: ['slots', 'sessions', 'uiSession'],
      /** Test-only seam; the Harness never calls this. */
      __resetConfigCacheForTests: resetConfigCacheForTests,
      apply(ctx) {
        const sessions = ctx.sessions
        const uiSession = ctx.uiSession
        const openFullSettings = ctx.get?.('pluginNavigation')
          ? () => ctx.get?.('pluginNavigation')?.openBundle(SETTINGS_NS)
          : undefined
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-combo',
          order: 50,
          locale: SETTINGS_NS,
        }, (props) => h(ComboRoot, { ...props, sessions, uiSession, openFullSettings })))

        // Clean up audio engine and gesture listeners when plugin unloads.
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => {
            return () => {
              resetConfigCacheForTests()
              lastSoundAt = -Infinity
              if (audioEngine !== null && typeof audioEngine.close === 'function') {
                try { audioEngine.close().catch?.(() => {}) } catch {}
                audioEngine = null
              }
              if (typeof cleanupGesture === 'function') {
                cleanupGesture()
                cleanupGesture = null
              }
            }
          }, 'dsh-combo: audio and gesture cleanup')
        }

        // The dedicated configuration page. `configForms` is injected softly, so
        // a profile without the settings plugin keeps the HUD and its local
        // quick panel; `whileServed` waits until the Host actually serves this
        // row's namespace, which is what makes a write possible.
        ctx.inject(['configForms'], (settingsCtx) => {
          const form = settingsCtx.configForms.get(SETTINGS_NS)
          if (form && typeof form.subscribe === 'function') {
            settingsCtx.effect(() => {
              let lastValue
              const sync = () => {
                const snap = form.getSnapshot()
                formLoading = snap.status === 'loading'
                if (snap.status === 'ready' && snap.value) {
                  formReady = true
                  if (snap.value !== lastValue) {
                    lastValue = snap.value
                    publishConfig(snap.value)
                  }
                } else if (formReady || (!formLoading && configListeners.size > 0 && !fetchStarted)) {
                  formReady = false
                  lastValue = undefined
                  fetchStarted = false
                  configGeneration += 1
                  readConfig()
                }
              }
              sync()
              const unsubscribe = form.subscribe(sync)
              return () => {
                unsubscribe()
                formReady = false
                formLoading = false
                fetchStarted = false
                configGeneration += 1
                if (configListeners.size > 0) readConfig()
              }
            }, `${SETTINGS_NS}: config form sync`)
          }
          settingsCtx.effect(() => settingsCtx.configForms.whileServed([SETTINGS_NS], () => settingsCtx.slots.inject(SETTINGS_SLOT, () => settingsCtx.slots.register({
            name: SETTINGS_SLOT,
            key: SETTINGS_NS,
            locale: SETTINGS_NS,
            inject: () => ({ form }),
          }, ComboSettingsPage))))
        })

        // Route visible UI text through the Client locale service.
        ctx.inject(['locale'], (localeCtx) => {
          const dict = (base, index) => ({ ...base, ...Object.fromEntries(
            Object.entries(SETTINGS_COPY).map(([key, pair]) => [key, pair[index]]),
          ) })
          localeCtx.effect(() => localeCtx.locale.register(SETTINGS_NS, {
            zh: dict(zhDict, 0), en: dict(enDict, 1),
          }), `${SETTINGS_NS}: dictionaries`)
        })
      },
    }
  },
})
