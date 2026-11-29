# Changelog

## Unreleased

- Reorganized the configuration into scoring, HUD appearance, effects, and sound. The simulator previews draft settings, and Save applies the draft to the current profile in one write.
- Browser quick tune now opens on demand and stays available when a streak ends. Saving a field replaces its browser override. Reset restores the profile's inherited values after confirmation through Save.
- Use a single active Session event subscription for the HUD and screen glow. Pace short stream updates together, release child streams at turn boundaries, and handle disabled feedback and reduced motion.
- Protect the configuration fallback with the Harness connection policy and declare compatibility with supported DeepSeek Harness prerelease runtimes.

## 0.8.0 — 2026-10-30

- **Subagent & Multi-Agent Combo Integration**:
  - Automatically track and include child subagents (`subagent`, `subagent_fork`, `spawn_teammate`, and workflow agents) into the active conversation's combo counter.
  - Subagent streaming tokens (both reasoning `thinking` and text generation) seamlessly accumulate onto the active streak with live pacing and particle feedback.
  - Subagent tool calls (such as `bash`, `read`, `glob`, `web_search`) increment the active combo, proudly labelled with the subagent context (e.g. `子智能体: bash` or `${label}: ${tool}`).
  - Child turn boundaries preserve the parent's ongoing combo streak and keep the countdown timer refreshed, eliminating idle dropouts while waiting for subagents to complete.
  - New configurable setting `includeSubagents` (defaults to `true`), with a 1-click toggle added to both the **Plugins → dsh-combo** configuration page and the HUD quick-tune popover.
  - Clean lifecycle management: child session event streams and retain references are automatically monitored with guarded asynchronous release on turn reset, parent session switch, or component unmount.
- **DSH Official Specification Alignment & Architectural Evolution**:
  - Decoupled core logic into a modular 5-Layer Pipeline: `src/presets.js` (constants), `src/state.js` (Event Normalizer & State Machine), `src/audio.js` (Audio Synthesis math).
  - Added comprehensive TypeScript declarations (`index.d.ts` and `client.d.ts`) and configured modern dual-face `types` exports.
  - Full internationalization (i18n): complete UI dictionaries in `locale/en.json` and `locale/zh.json`, dynamically bound to DSH `ctx.locale` service with graceful fallbacks.
  - Replaced legacy/non-standard CSS variables with official `--dsw-alias-*` theme tokens, guaranteeing contrast and consistency across Light and Dark themes.
  - Declared `engines.dsh: ^0.2.0`, `@deepseek-ai/cordis` peerDependency, and top-level `icon` metadata in `package.json`.
  - Enriched Schemastery `Config` schema with typed unions (`z.number()`, `z.boolean()`, `z.string()`) and descriptions for DSH `Config.listConfigs` inspection.
  - Bound AudioContext and window gesture listeners to Cordis `ctx.effect()` for automatic disposal on plugin unload/reload.
  - Built comprehensive Cordis contract test suite (`test/contract.test.mjs`) covering Context lifecycle, fiber disposal, projection checkpoints, and restore floor calculation.
  - Enhanced CI workflow with cross-platform (Linux/macOS/Windows) and multi-version Node.js matrix testing.

## 0.7.0 — 2026-10-17

- **Immersion Enhancements**:
  - Added full-screen ambient energy vignette (`screenVignette`) with breathing animation that scales with active streak tiers (10+). Fixed hex color parsing when RGB channels contain zero (e.g. `#ff0000`).
  - Added floating milestone achievement banners (`showMilestones`) triggered at streak milestones (10x, 20x, 50x, 100x, etc.).
  - Added critical hit badge (`showCrit`) displaying `CRIT!` on high-throughput token bursts.
  - Added post-turn victory recap card (`recapCard`) summarizing completed combo streaks with letter grading.
- **HUD & UI Refinements**:
  - Keep hidden setting selectors out of keyboard navigation and respect reduced-motion preferences for the screen vignette.
  - Added a 1-click preset switching bar at the top of the HUD quick-tune popover.
  - Reorganized settings groups to avoid duplicate controls and align tab hierarchies between the popover and Plugins configuration page.
- **Backward Compatibility & Strict Type Safety**:
  - Restored robust Schemastery configuration loader parsing so legacy string-quoted YAML settings (such as `soundVolume: '0.35'`, `expireMs: '0'`, or string booleans) load smoothly without throwing type errors.
  - Upgraded test harness Schemastery shim with strict type validation to continuously guard against schema regressions.
- **Modularized Documentation & Badges**:
  - Split the complete 38-property schema and tuning options out of the main README into dedicated English and Chinese references (`docs/configuration.md` and `docs/configuration.zh-CN.md`).
  - Added standard repository badges including official dsh-plugin.org listing, npm version, CI status, license, and DSH compatibility tags.

## 0.6.0 — 2026-10-04

- **Functional Countdown Bar & Explicit Infinite Idle Reset**: Synchronized the countdown bar with the combo idle timeout lifecycle so the progress bar genuinely drives combo expiration. When an idle timeout is active, the bar empties and resets the combo upon expiration; when idle reset is set to `0` (Infinite mode), the combo runs indefinitely without idle expiration. Added explicit `[ ∞ 无限 | 5秒 | 10秒 | 30秒 | 60秒 ]` quick preset selectors and localized value formatting (`无限 (永不清零)`) in both the Plugins configuration page and the HUD quick-tune popover. Fixed appearance schema persistence for `expireMs` and `pinPromptMs` in local quick tune.
- **Real-time Streaming Token Combos**: Listen directly to `assistant/live-chunk` deltas on the session event source to compute streaming token increments with smooth 40 ms pacing as the model generates text. Supports three combo modes: `hybrid` (streaming tokens + tool calls), `tokens` (streaming only), and `tools` (classic turn/round-based). Configurable `tokensPerCombo` ratio.
- **5 Distinct Visual Presets**: Enhanced visual themes with distinct physical mechanics: `particles` (crystalline particles), `fireworks` (spherical radial burst), `slash` (high-velocity laser blade incision & cross flash), `aura` (billowing plasma energy core), and `glitch` (cyberpunk chromatic scanline tear). Core keyframes built directly into local styles for zero-dependency rendering.
- **6 Synthesized Web Audio Sound Themes**: Added pure Web Audio sound designs with automatic node lifecycle cleanup: `blip` (soft chime), `keyboard` (mechanical switch click & chassis thock), `bubble` (satisfying liquid pop), `arcade` (8-bit chiptune arpeggio), `laser` (sci-fi plasma blaster), and `melodic` (crystal music box pentatonic chimes). Cooldown optimized to 35 ms for fluid rapid typing accompaniment.
- **5 Color Themes & Extended Count Tiers**: Added `classic`, `cyberpunk`, `sunset`, `matrix`, and `frost` palettes. Extended count tiers up to 500+ with cosmic violet (100+), cyber cyan (200+), inferno crimson (300+), and hyper prismatic rainbow (500+).
- **Embedded Live HUD Mini Simulator & Multi-tab Settings**: The configuration page under **Plugins → dsh-combo** features a real-time interactive mini HUD simulator, live stroke testing, and structured tabs (Basic, Effects, Appearance, Sound, Display, Advanced, and About).

## 0.5.0 — 2026-10-03

- Count each completed model round as one combo alongside tool calls; ignore stream chunks, failures, interrupted output, history replacements and repeated settlement. Rebuild projection checkpoints with state version 3.
- Drive number, bar, glow and particle colors from combo count across all presets. Explicit color overrides remain supported.
- Replace rising electronic beeps with quiet 75 ms percussive hits, bounded musical tier pitches, a downward envelope and a 60 ms overlap guard. Locked browsers drop automatic hits rather than queueing them.

## 0.4.0 — 2026-10-02

- Added a dedicated configuration page: the bundle now appears under **Plugins → dsh-combo → 配置** with every setting in one place, saved into the profile's row config instead of one browser's local storage.
- Added the sound controls the HUD panel was missing — switch, volume, starting combo and a 试听 audition — so the synthesized blip can be turned on without editing YAML.
- The Host half now declares a Schemastery `Config` with volatile fields, so a saved setting is committed into the running references and applies without restarting; the config route serves the live values, and the HUD repaints after a save.
- Saving a key from the configuration page clears that key's per-browser quick-tune override, so the profile value is what you see.
- Split the settings controls into one shared kit so the HUD panel and the configuration page cannot drift apart.

## 0.3.0 — 2026-10-02

- Added a remaining-time countdown bar that refills on tool calls and keeps its deadline across cosmetic changes.
- Added a live appearance panel with 22 controls, including effect threshold/frequency, shake, colors, meter size, particles, offsets and visibility; settings persist locally and can be reset.
- Use the original call timestamp when adopting a conversation; countdown stays functional with reduced motion or feedback disabled.

- Replaced the glass card with a PowerMode-style white multiplier, bright top bar and colored glow.
- Added particles, flames, fireworks and rift presets, with an inline selector and locally saved preference.
- Added the default `preset` configuration and respected theme colors and reduced motion across presets.
- Clear transient effects when switching conversations.

## 0.2.2 — 2026-10-02

- Reworked the combo HUD into a glassy meter with a compact vector pin control.
- Added a radial flash and tier-scaled spark burst on every tool call while particles are enabled.
- Strengthened the number pop and floating gain feedback.

## 0.2.1 — 2026-10-02

- Fixed the root overlay to read the active Session from `uiSession.adapter.current` and subscribe through `sessions.binding(id).session.projections`.
- Updated the Client fixture to model the current public DSH Session Controller contract.
- Exported `./package.json` for Client package discovery and removed the unnecessary `dsh.client.immediately` flag.
- Restored an empty render when the HUD is disabled, expired, or has no combo; removed the temporary mount diagnostic.
- Made `animation: strong` visibly stronger and documented the package, install, configuration, and troubleshooting paths in English and Chinese.
