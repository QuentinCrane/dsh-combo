/**
 * Local harness — Client half.
 *
 * Loads the real browser bundle through a `window.__ModuleLoader__` stub with a
 * React/DOM stand-in, then asserts the HUD's data wiring, its presentation
 * tiers, the kept (pinned) streak, the idle break and the sound gate.
 *   node --import ./test/register.mjs --test test/client.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as React from './react-shim.mjs'

const BUNDLE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const DEFAULT_CONFIG = {
  enabled: true,
  showToolName: true,
  animation: 'normal',
  particles: true,
  position: 'top-right',
  expireMs: 0,
  sound: false,
  soundVolume: 0.35,
  soundFrom: 10,
  pinPromptMs: 5000,
}

/** Let the bundle's config fetch settle before asserting config-dependent behavior. */
const settle = async () => {
  for (let tick = 0; tick < 3; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * A thenable that runs its chain synchronously, so a single `mountCombo` call is
 * enough to observe the fetched config without awaiting the microtask queue.
 */
function syncThenable(value) {
  const chain = {
    then: (onFulfilled) => (onFulfilled === undefined ? chain : syncThenable(onFulfilled(value))),
    // The bundle's own catch() must never swallow a passing chain.
    catch: () => chain,
    finally: (onFinally) => {
      onFinally?.()
      return chain
    },
  }
  return chain
}

const response = (payload) => ({ ok: true, json: () => payload })

/** A `localStorage` stand-in that outlives one bundle instance, like the real one. */
function fakeStorage() {
  const entries = new Map()
  return {
    getItem: (key) => (entries.has(key) ? entries.get(key) : null),
    setItem: (key, value) => { entries.set(key, String(value)) },
    removeItem: (key) => { entries.delete(key) },
    clear: () => entries.clear(),
    keys: () => [...entries.keys()],
    raw: entries,
  }
}

/** A WebAudio stand-in that records every blip the bundle tries to play. */
function fakeAudio(state = 'running') {
  const played = []
  const contexts = []
  let disconnectedOscs = 0
  let disconnectedGains = 0
  class FakeOscillator {
    constructor() {
      this.type = 'sine'
      this.hz = 0
      this.frequency = { setValueAtTime: (value) => { this.hz = value }, exponentialRampToValueAtTime: (value) => { this.endHz = value } }
    }
    connect() {}
    start() { played.push({ type: this.type, hz: this.hz, endHz: this.endHz }) }
    stop() {
      if (typeof this.onended === 'function') {
        this.onended()
      }
    }
    disconnect() { disconnectedOscs += 1 }
  }
  class FakeGain {
    constructor() {
      this.gain = { setValueAtTime() {}, exponentialRampToValueAtTime() {} }
    }
    connect() {}
    disconnect() { disconnectedGains += 1 }
  }
  class FakeAudioContext {
    constructor() {
      this.state = state
      contexts.push(this)
      this.currentTime = 0
      this.destination = {}
    }
    createOscillator() { return new FakeOscillator() }
    createGain() { return new FakeGain() }
    resume() {}
  }
  return {
    played,
    contexts,
    get disconnectedOscs() { return disconnectedOscs },
    get disconnectedGains() { return disconnectedGains },
    advance: () => { for (const context of contexts) context.currentTime += .1 },
    Ctor: FakeAudioContext,
  }
}

/**
 * A stand-in for the Host settings form the Plugins page hands a bundle
 * (`ctx.configForms.get(ns)`): a revisioned snapshot plus the documented write
 * queue, so a test can watch exactly what the configuration page sends.
 */
function fakeForm(options = {}) {
  const writes = []
  const listeners = new Set()
  let snapshot = {
    status: options.status ?? 'ready',
    value: options.value ?? {},
    base: options.base ?? options.value ?? {},
    user: options.user ?? {},
    revision: options.revision ?? 1,
    writable: options.writable !== false,
    mode: 'host',
  }
  return {
    writes,
    replace(next) {
      snapshot = { ...snapshot, ...next }
      for (const listener of listeners) listener()
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    mutate: async (ops, revision) => {
      writes.push({ ops: structuredClone(ops), revision })
      if (options.refuse === true || revision !== snapshot.revision) return false
      const value = { ...snapshot.value }
      const user = { ...snapshot.user }
      for (const op of ops) {
        const key = op.path[0]
        if (op.op === 'set') {
          user[key] = op.value
          value[key] = op.value
        } else {
          delete user[key]
          value[key] = snapshot.base[key]
        }
      }
      snapshot = { ...snapshot, value, user, revision: (revision ?? snapshot.revision) + 1 }
      for (const listener of listeners) listener()
      return true
    },
  }
}

/** The real `localStorage` (absent in Node), restored whenever a mount has no stand-in. */
const originalStorage = globalThis.localStorage

/** Mount the bundle against one session whose combo value the test drives. */
function mountCombo(options = {}) {
  const config = { ...DEFAULT_CONFIG, ...(options.config ?? {}) }
  const initialSessionId = Object.hasOwn(options, 'sessionId') ? options.sessionId : 'session-1'

  // One projection face per session, exactly as the Session Controller keeps it.
  const faces = new Map()
  const faceOf = (sessionId) => {
    if (!faces.has(sessionId)) {
      let value = sessionId === initialSessionId
        ? (options.combo ?? { combo: 0, tool: '' })
        : { combo: 0, tool: '' }
      const listeners = new Set()
      faces.set(sessionId, {
        getSnapshot: () => value,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        set(next) { value = next; for (const listener of listeners) listener() },
      })
    }
    return faces.get(sessionId)
  }
  const comboFace = faceOf(initialSessionId)

  // A switchable active session; the snapshot is cached like a real store's, so
  // React's identity check on `getSnapshot` behaves as it does in the browser.
  // The value mirrors `uiSession.adapter.current`: the session id is carried on
  // `key` (an absent binding is `{ key: undefined }`), never on a `sessionId`
  // field. `sessions.binding(id).session.projections` supplies the face.
  const bindingOf = (sessionId) => ({ key: sessionId, hooks: {}, keyedHooks: {}, props: {} })
  let activeSessionId = initialSessionId
  let sessionSnapshot = bindingOf(activeSessionId)
  const sessionListeners = new Set()
  const current = {
    getSnapshot: () => sessionSnapshot,
    subscribe(listener) { sessionListeners.add(listener); return () => sessionListeners.delete(listener) },
    activate(next) {
      if (next === activeSessionId) return
      activeSessionId = next
      sessionSnapshot = bindingOf(next)
      for (const listener of sessionListeners) listener()
    },
  }

  const eventSources = new Map()
  const eventSourceOf = (sessionId) => {
    if (options.eventSource) return options.eventSource
    if (!eventSources.has(sessionId)) {
      const listeners = new Set()
      let snapshot = { hasMore: false, revision: 0, change: { kind: 'replace', entries: [] } }
      eventSources.set(sessionId, {
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
        getSnapshot() { return snapshot },
        append(entry) {
          snapshot = { hasMore: false, revision: snapshot.revision + 1, change: { kind: 'append', entries: [entry] } }
          for (const fn of listeners) fn()
        },
        appendBatch(entries) {
          snapshot = { hasMore: false, revision: snapshot.revision + 1, change: { kind: 'append', entries } }
          for (const fn of listeners) fn()
        },
      })
    }
    return eventSources.get(sessionId)
  }

  let listSnapshot = options.listSnapshot ?? { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }
  const listListeners = new Set()
  const list = {
    getSnapshot: () => listSnapshot,
    subscribe: (fn) => { listListeners.add(fn); return () => listListeners.delete(fn) },
    set: (next) => { listSnapshot = next; for (const fn of listListeners) fn() },
  }

  const retainedRefs = []
  const sessions = {
    binding: (sessionId) => ({
      session: { projections: { faceOf: () => faceOf(sessionId) } },
      eventSource: eventSourceOf(sessionId),
    }),
    list,
    retain: (childId, meta) => {
      if (options.retain) return options.retain(childId, meta)
      let released = false
      const ref = {
        childId,
        meta,
        ready: Promise.resolve({
          eventSource: eventSourceOf(childId),
        }),
        get released() { return released },
        release: () => { released = true },
      }
      retainedRefs.push(ref)
      return ref
    },
  }

  let factory = null
  const previousWindow = globalThis.window
  const previousFetch = globalThis.fetch
  globalThis.window = { ...(options.browserPacing ? { requestAnimationFrame() {} } : {}), __ModuleLoader__: { load: (registration) => { factory = registration.factory } } }
  globalThis.fetch = () => syncThenable(response({ revision: 2, config }))
  // A storage stand-in must outlive the mount that installed it: the test keeps
  // driving the HUD long after this function returns. Each mount therefore
  // retires the previous stand-in instead of restoring it in a `finally`.
  globalThis.localStorage = options.storage !== undefined ? options.storage : originalStorage
  let mounted = null
  let module = null
  let settingsPage = null
  let appliedEffects = []
  try {
    // The bundle is a classic script; a function scope supplies its globals. The
    // config fetch starts on the first render, so it stays stubbed until then.
    new Function('window', BUNDLE)(globalThis.window)

    assert.ok(factory, 'the bundle must register a factory')
    module = factory((specifier) => {
      if (specifier === 'react') return React
      throw new Error(`unexpected require(${specifier})`)
    })
    module.__resetConfigCacheForTests?.()

    const registered = []
    appliedEffects = []
    settingsPage = null
    module.apply({
      sessions,
      uiSession: { adapter: { current } },
      slots: {
        inject: (owner, callback) => callback(),
        register: (slotOptions, component) => { registered.push({ slotOptions, component }); return component },
      },
      effect: (factory, label) => {
        appliedEffects.push({ factory, label })
        return factory()
      },
      // The settings page is injected softly; a test opts in by handing over a
      // form, and `served: false` keeps the Host from serving the namespace.
      inject: (services, callback) => {
        if (!services.includes('configForms') || options.form === undefined) return
        callback({
          configForms: {
            get: () => options.form,
            whileServed: (namespaces, register) => (options.served === false ? () => {} : register(new Set(namespaces))),
          },
          slots: {
            inject: (owner, inner) => inner(),
            register: (slotOptions, component) => { settingsPage = component; return component },
          },
          effect: (factory) => factory(),
        })
      },
    })
    assert.equal(registered.length, 1)
    assert.equal(registered[0].slotOptions.name, 'shell.overlay')

    mounted = React.mount(React.createElement(registered[0].component, {}))
  } finally {
    globalThis.fetch = previousFetch
    globalThis.window = previousWindow
  }

  return { mounted, comboFace, current, faceOf, module, settingsPage, storage: options.storage, eventSource: eventSourceOf(initialSessionId), eventSourceOf, list, retainedRefs, appliedEffects }
}

/** Text directly inside nodes (not the whole subtree). */
const ownText = (node) => (node?.children ?? [])
  .map((child) => (child.kind === 'text' ? child.value : ''))
  .join('')
/** Text inside one node's direct children, e.g. the number and label of the pill. */
const nestedText = (node) => (node?.children ?? []).map(ownText).join('')

const findAll = (mounted, predicate) => mounted.all().filter(predicate)
const settingOf = (mounted, key) => mounted.find(node => node.attributes?.['data-dsh-combo-setting'] === key)
const chooseSection = (mounted, id) => {
  mounted.find(node => node.attributes?.['data-section'] === id).props.onClick()
  mounted.update()
}
const openQuick = (mounted, section = 'appearance') => {
  const gear = mounted.find(node => node.attributes?.['data-dsh-combo-settings'] !== undefined)
  gear.props.onToggle({ currentTarget: { open: true } })
  mounted.update()
  chooseSection(mounted, section)
}
/** The root HUD container (fixed to a viewport corner), or undefined when hidden. */
const hud = (mounted) => findAll(mounted, (node) => node.attributes?.['data-dsh-combo'] !== undefined)[0]
/** The pill holding the number and the label. */
const badge = (mounted) => findAll(mounted, (node) => node.attributes?.['data-dsh-combo-badge'] !== undefined)[0]
const pinButton = (mounted) => findAll(mounted, (node) => node.attributes?.['data-dsh-combo-pin'] !== undefined)[0]
const gainLabel = (mounted) => findAll(mounted, (node) => typeof node.style?.animation === 'string' && node.style.animation.startsWith('dshcombo-float-'))[0]
const toolLabel = (mounted) => findAll(mounted, (node) => typeof node.style?.fontFamily === 'string' && node.style.fontFamily.includes('monospace'))[0]
const burst = (mounted) => findAll(mounted, (node) => node.attributes?.['data-dsh-combo-burst'] !== undefined)
const sparks = (mounted) => findAll(mounted, (node) => typeof node.style?.animation === 'string' && node.style.animation.startsWith('dshcombo-spark-'))

/** Press the HUD's pin control, as a user click would. */
function clickPin(mounted) {
  const button = pinButton(mounted)
  assert.ok(button, 'the pin control must be on screen to be clicked')
  assert.equal(typeof button.props.onClick, 'function', 'the pin control must be clickable')
  button.props.onClick()
  mounted.update()
}

test('nothing renders while the combo is zero', () => {
  const { mounted } = mountCombo({ combo: { combo: 0, tool: '' } })
  assert.equal(hud(mounted), undefined)
})

test('the HUD can start on the welcome screen and follow the first selected session', async () => {
  const { mounted, current, faceOf } = mountCombo({ sessionId: undefined })
  await settle()
  assert.equal(hud(mounted), undefined)
  current.activate('first')
  faceOf('first').set({ combo: 3, tool: 'read' })
  mounted.update()
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '3')
})

// The two declarations below are different things, and confusing them leaves the
// entry pending forever with "waiting for services: <package name>". This pair of
// cases is the regression guard for exactly that boot failure.
test('the module declares client SERVICE dependencies, not packages', () => {
  const { module } = mountCombo({ combo: { combo: 0, tool: '' } })
  assert.deepEqual(module.inject, ['slots', 'sessions', 'uiSession'])
  assert.equal(module.name, 'dsh-combo')
  for (const dependency of module.inject) {
    assert.equal(dependency.includes('/'), false, `${dependency} looks like a package, not a service`)
    assert.equal(dependency.startsWith('@'), false, `${dependency} looks like a package, not a service`)
  }
})

test('package.json declares the packages that provide those services', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(manifest.dsh.client.inject, [
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-api-session-controller',
    '@deepseek-ai/dsh-client-ui-session',
    '@deepseek-ai/dsh-client-ui-settings',
    '@deepseek-ai/dsh-client-ui-plugin-manager',
    '@deepseek-ai/dsh-client-locale',
  ])
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, undefined,
    'ordinary feature plugins do not use the stage-one preload mark')
  const clientExport = typeof manifest.exports['./client'] === 'object' ? manifest.exports['./client'].default : manifest.exports['./client']
  assert.equal(clientExport, './client.js')
  assert.equal(manifest.exports['./package.json'], './package.json')
  assert.equal(manifest.icon, './icon.svg', 'package root must declare top-level icon field')
  assert.match(manifest.engines?.dsh, /0\.2\.2-rc\.5/, 'range admits the tested prerelease')
  assert.ok(manifest.peerDependencies['@deepseek-ai/cordis'], 'manifest must declare @deepseek-ai/cordis peer')
  assert.ok(manifest.peerDependencies['@deepseek-ai/schemastery'], 'manifest must declare @deepseek-ai/schemastery peer')
})

test('the active Session is resolved through the public binding and projection faces', async () => {
  // The root UI binding is exposed by `uiSession.adapter.current`; the Session
  // Controller then exposes its projections through `sessions.binding(id)`.
  const { mounted, comboFace } = mountCombo({ combo: { combo: 0, tool: '' } })
  await settle()
  comboFace.set({ combo: 4, tool: 'read' })
  mounted.update()
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '4',
    'a binding read through the wrong field leaves the HUD permanently empty')
})

test('one tool call paints "1×" in the calm tier', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 0, tool: '' } })
  await settle()
  comboFace.set({ combo: 1, tool: 'read' })
  mounted.update()
  const root = hud(mounted)
  assert.ok(root, 'the HUD must appear at combo 1')
  assert.equal(root.attributes['data-dsh-combo'], 'calm')
  assert.equal(nestedText(badge(mounted)), '1×')
  assert.ok(toolLabel(mounted), 'the current tool name is shown')
  assert.equal(ownText(toolLabel(mounted)), 'read')
})

test('tier thresholds match the spec', async () => {
  const cases = [
    [4, 'calm', '4×'],
    [5, 'calm', '5×'],
    [9, 'calm', '9×'],
    [10, 'warm', '10×'],
    [19, 'warm', '19×'],
    [20, 'hot', '20×'],
    [49, 'hot', '49×'],
    [50, 'blaze', '50×'],
    [53, 'blaze', '53×'],
  ]
  for (const [score, tier, text] of cases) {
    const { mounted, comboFace } = mountCombo({ combo: { combo: score - 1, tool: 'bash' } })
    await settle()
    comboFace.set({ combo: score, tool: 'bash' })
    mounted.update()
    const root = hud(mounted)
    assert.equal(root.attributes['data-dsh-combo'], tier, `combo ${score} picks tier ${tier}`)
    assert.equal(root.attributes['data-dsh-combo-score'], String(score))
    assert.equal(nestedText(badge(mounted)), text, `combo ${score} renders its number`)
    const number = badge(mounted).children[0]
    assert.equal(number.style.fontSize, score >= 50 ? '68px' : score >= 20 ? '64px' : score >= 10 ? '60px' : '56px',
      `combo ${score} scales the number with its tier`)
  }
})

test('each increment restarts the pop animation', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 0, tool: '' } })
  await settle()
  comboFace.set({ combo: 1, tool: 'read' })
  mounted.update()
  const first = badge(mounted).style.animation
  comboFace.set({ combo: 2, tool: 'grep' })
  mounted.update()
  const next = badge(mounted).style.animation
  assert.notEqual(first, next, 'the animation must be re-triggered by a new name')
  assert.match(next, /^dshcombo-pop-2/)
  const gain = gainLabel(mounted)
  assert.ok(gain, 'the +1 float is rendered')
  assert.equal(ownText(gain), '+1 grep')
})

test('motion names cycle through a bounded ring however long the run', async () => {
  // The keyframe sheet is rendered once, so a long run must reuse names rather
  // than mint a new keyframe per call.
  const { mounted, comboFace } = mountCombo({ combo: { combo: 0, tool: '' } })
  await settle()
  for (let score = 1; score <= 40; score += 1) {
    comboFace.set({ combo: score, tool: 'bash' })
    mounted.update()
  }
  const styles = findAll(mounted, (node) => node.type === 'style')
  assert.equal(styles.length, 1)
  const sheet = styles[0].children.map((child) => child.value ?? '').join('')
  const names = new Set([...sheet.matchAll(/@keyframes ([a-z0-9-]+)/g)].map((match) => match[1]))
  assert.equal(names.size, 81, 'nine bounded animation families plus nine shared animations')
  for (const name of ['slash-beam', 'cross-flash', 'aura-pulse', 'glitch-slice']) {
    assert.ok(names.has(`dshcombo-${name}`), `the stylesheet defines the ${name} effect used by the HUD`)
  }
  assert.match(badge(mounted).style.animation, /^dshcombo-pop-0/, 'score 40 wraps into the ring')
})

test('parallel calls land as one jump of +N', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 7, tool: 'read' } })
  await settle()
  comboFace.set({ combo: 10, tool: 'bash' })
  mounted.update()
  assert.equal(ownText(gainLabel(mounted)), '+3 bash')
})

test('the finished run is offered for keeping, then fades', async () => {
  const { mounted, comboFace } = mountCombo({ config: { pinPromptMs: 40 }, combo: { combo: 6, tool: 'edit' } })
  await settle()
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  const root = hud(mounted)
  assert.ok(root, 'the keep-prompt keeps a finished run on screen for a moment')
  assert.equal(root.attributes['data-dsh-combo-ghost'], 'true')
  assert.equal(root.attributes['data-dsh-combo-score'], '6')
  assert.equal(badge(mounted).style.opacity, 0.55, 'the prompt is deliberately quiet')
  assert.ok(pinButton(mounted), 'the prompt carries the pin control')
  await wait(90)
  mounted.update()
  assert.equal(hud(mounted), undefined, 'and then it is gone')
})

test('a one-call run is not worth offering to keep', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 1, tool: 'read' } })
  await settle()
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  assert.equal(hud(mounted), undefined)
})

test('pinPromptMs: 0 drops the keep-prompt entirely', async () => {
  const { mounted, comboFace } = mountCombo({ config: { pinPromptMs: 0 }, combo: { combo: 9, tool: 'bash' } })
  await settle()
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  assert.equal(hud(mounted), undefined)
})

test('a pinned streak survives the turn boundary and keeps accumulating', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 12, tool: 'edit' } })
  await settle()
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  clickPin(mounted)

  let root = hud(mounted)
  assert.equal(root.attributes['data-dsh-combo-pinned'], 'true')
  assert.equal(root.attributes['data-dsh-combo-score'], '12', 'pinning adopts the finished run')

  // The next turn continues the streak instead of restarting it.
  comboFace.set({ combo: 1, tool: 'read' })
  mounted.update()
  root = hud(mounted)
  assert.equal(root.attributes['data-dsh-combo-score'], '13', 'the streak continues across turns')
  assert.equal(root.attributes['data-dsh-combo-ghost'], 'false')
  assert.equal(root.attributes['data-dsh-combo'], 'warm', 'the kept streak drives the tier')

  comboFace.set({ combo: 2, tool: 'grep' })
  mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '14')

  // And a later boundary folds the new run in rather than dropping it.
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '14', 'the kept streak survives another turn end')
})

test('unpinning clears the kept streak', async () => {
  const storage = fakeStorage()
  const { mounted, comboFace } = mountCombo({ storage, combo: { combo: 5, tool: 'bash' } })
  await settle()
  clickPin(mounted)
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '5')
  assert.equal(storage.keys().length, 1, 'the pin is persisted per session')

  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '5')

  clickPin(mounted)
  assert.equal(hud(mounted), undefined, 'clearing drops the streak and the idle run paints nothing')
  assert.equal(storage.keys().length, 0, 'an idle pin leaves no trace in storage')
})

test('a kept streak is remembered across a remount', async () => {
  const storage = fakeStorage()
  const first = mountCombo({ storage, combo: { combo: 8, tool: 'edit' } })
  await settle()
  clickPin(first.mounted)
  assert.equal(hud(first.mounted).attributes['data-dsh-combo-pinned'], 'true')

  // A fresh page load: same session, same storage, the same live run.
  const second = mountCombo({ storage, combo: { combo: 8, tool: 'edit' } })
  await settle()
  const root = hud(second.mounted)
  assert.ok(root, 'the kept streak is still on screen after a reload')
  assert.equal(root.attributes['data-dsh-combo-pinned'], 'true')
  assert.equal(root.attributes['data-dsh-combo-score'], '8', 'the live run is not counted twice')
  assert.equal(root.attributes['data-dsh-combo'], 'calm', '8 keeps its own tier')
})

test('a run that ended while the page was away is folded into the streak', async () => {
  const storage = fakeStorage()
  const first = mountCombo({ storage, combo: { combo: 8, tool: 'edit' } })
  await settle()
  clickPin(first.mounted)

  // The page comes back on a *new* run: the Host reports 1, so the 8 that
  // finished while nobody was watching must be folded in, not lost.
  const second = mountCombo({ storage, combo: { combo: 1, tool: 'bash' } })
  await settle()
  assert.equal(hud(second.mounted).attributes['data-dsh-combo-score'], '9')
})

test('a kept streak belongs to its own conversation', async () => {
  const storage = fakeStorage()
  const { mounted, comboFace, current, faceOf } = mountCombo({ storage, combo: { combo: 6, tool: 'edit' } })
  await settle()
  clickPin(mounted)
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '6')

  // Another conversation must not inherit the streak it never earned.
  current.activate('session-2')
  mounted.update()
  assert.equal(hud(mounted), undefined, 'session-2 has counted nothing yet')

  faceOf('session-2').set({ combo: 3, tool: 'bash' })
  mounted.update()
  const other = hud(mounted)
  assert.equal(other.attributes['data-dsh-combo-pinned'], 'false')
  assert.equal(other.attributes['data-dsh-combo-score'], '3')

  // And going back restores the kept streak, still persisted.
  current.activate('session-1')
  mounted.update()
  const back = hud(mounted)
  assert.equal(back.attributes['data-dsh-combo-pinned'], 'true')
  assert.equal(back.attributes['data-dsh-combo-score'], '6')
})

test('switching conversation offers no keep-prompt', async () => {
  const { mounted, current } = mountCombo({ combo: { combo: 9, tool: 'bash' } })
  await settle()
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '9')

  current.activate('session-2')
  mounted.update()
  assert.equal(hud(mounted), undefined, 'a conversation change is not a finished run')
})

test('adopting a conversation that already has calls is not an increment', async () => {
  const { mounted, current, faceOf } = mountCombo({ combo: { combo: 9, tool: 'bash' } })
  await settle()
  // Calls that happened before this conversation was opened are not increments
  // we watched: adopting it must not pop a "+N" or read the switch as a reset.
  faceOf('session-2').set({ combo: 2, tool: 'read' })
  current.activate('session-2')
  mounted.update()
  assert.equal(gainLabel(mounted), undefined, 'adopting a conversation is not an increment')
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '2')
})

test('a corrupt or foreign pin record never breaks the HUD', async () => {  const storage = fakeStorage()
  storage.setItem('dsh-combo:pin:session-1', '{not json')
  const { mounted, comboFace } = mountCombo({ storage, combo: { combo: 3, tool: 'read' } })
  await settle()
  assert.equal(hud(mounted).attributes['data-dsh-combo-pinned'], 'false')
  comboFace.set({ combo: 4, tool: 'read' })
  mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '4')
})

test('an idle break hides an abandoned combo, and a new call brings it back', async () => {
  const { mounted, comboFace } = mountCombo({ config: { expireMs: 40 }, combo: { combo: 5, tool: 'bash' } })
  await settle()
  assert.ok(hud(mounted), 'the combo is live')
  await wait(90)
  mounted.update()
  assert.equal(hud(mounted), undefined, 'the idle break retires the abandoned number')

  comboFace.set({ combo: 1, tool: 'read' })
  mounted.update()
  assert.ok(hud(mounted), 'the next call starts a fresh visible run')
})

test('expireMs: 0 (the default) never retires a combo', async () => {
  const { mounted } = mountCombo({ combo: { combo: 7, tool: 'bash' } })
  await settle()
  await wait(60)
  mounted.update()
  assert.ok(hud(mounted))
})

test('a kept streak is exempt from the idle break', async () => {
  const { mounted } = mountCombo({ config: { expireMs: 40 }, combo: { combo: 9, tool: 'bash' } })
  await settle()
  clickPin(mounted)
  await wait(90)
  mounted.update()
  const root = hud(mounted)
  assert.ok(root, 'a pin says "do not drop this", so the idle break yields')
  assert.equal(root.attributes['data-dsh-combo-score'], '9')
})

test('sound stays silent unless it is switched on', async () => {
  const audio = fakeAudio()
  const previous = globalThis.AudioContext
  globalThis.AudioContext = audio.Ctor
  try {
    const { mounted, comboFace } = mountCombo({ combo: { combo: 20, tool: 'bash' } })
    await settle()
    comboFace.set({ combo: 21, tool: 'bash' })
    mounted.update()
    assert.equal(audio.played.length, 0, 'sound defaults to off')
  } finally {
    globalThis.AudioContext = previous
  }
})

test('sound uses soft downward hits with bounded musical tier pitches', async () => {
  const audio = fakeAudio()
  const previous = globalThis.AudioContext
  globalThis.AudioContext = audio.Ctor
  try {
    const { mounted, comboFace } = mountCombo({
      config: { sound: true, soundFrom: 10, soundVolume: 0.5 },
      combo: { combo: 8, tool: 'bash' },
    })
    await settle()
    comboFace.set({ combo: 9, tool: 'bash' })
    mounted.update()
    assert.equal(audio.played.length, 0, 'nothing below the threshold')

    comboFace.set({ combo: 10, tool: 'bash' })
    mounted.update()
    assert.equal(audio.played.length, 1, 'the crossing call beeps')
    comboFace.set({ combo: 11, tool: 'bash' })
    mounted.update()
    assert.equal(audio.played.length, 1, 'rapid calls coalesce into one hit')
    audio.advance()
    comboFace.set({ combo: 12, tool: 'bash' })
    mounted.update()
    assert.equal(audio.played.length, 2)
    assert.equal(audio.played[1].hz, audio.played[0].hz, 'ordinary calls retain their tier pitch')
    audio.advance()
    comboFace.set({ combo: 50, tool: 'bash' })
    mounted.update()
    assert.equal(audio.played[2].hz, 523.25)
    assert.ok(audio.played.every(hit => hit.type === 'sine' && hit.endHz < hit.hz), 'all tiers are soft falling hits')
  } finally {
    globalThis.AudioContext = previous
  }
})

test('sound themes synthesize distinct waveforms and pitch profiles', async () => {
  const audio = fakeAudio()
  const previous = globalThis.AudioContext
  globalThis.AudioContext = audio.Ctor
  try {
    for (const theme of ['keyboard', 'bubble', 'arcade', 'laser', 'melodic']) {
      audio.played.length = 0
      const prevOscs = audio.disconnectedOscs
      const prevGains = audio.disconnectedGains
      const { mounted, comboFace } = mountCombo({
        config: { sound: true, soundFrom: 1, soundVolume: 0.5, soundTheme: theme },
        combo: { combo: 0, tool: '' },
      })
      await settle()
      comboFace.set({ combo: 1, tool: 'bash' })
      mounted.update()
      assert.ok(audio.played.length > 0, `theme ${theme} plays audio`)
      assert.ok(audio.disconnectedOscs > prevOscs, `theme ${theme} disconnects oscillators on finish`)
      assert.ok(audio.disconnectedGains > prevGains, `theme ${theme} disconnects gain nodes on finish`)
    }
  } finally {
    globalThis.AudioContext = previous
  }
})

test('soundFrom: 0 beeps from the very first call, and volume 0 is silence', async () => {
  const audio = fakeAudio()
  const previous = globalThis.AudioContext
  globalThis.AudioContext = audio.Ctor
  try {
    const loud = mountCombo({ config: { sound: true, soundFrom: 0 }, combo: { combo: 0, tool: '' } })
    await settle()
    loud.comboFace.set({ combo: 1, tool: 'read' })
    loud.mounted.update()
    assert.equal(audio.played.length, 1)

    const muted = mountCombo({ config: { sound: true, soundFrom: 0, soundVolume: 0 }, combo: { combo: 0, tool: '' } })
    await settle()
    muted.comboFace.set({ combo: 1, tool: 'read' })
    muted.mounted.update()
    assert.equal(audio.played.length, 1, 'a zero volume is not a blip')
  } finally {
    globalThis.AudioContext = previous
  }
})

test('a missing AudioContext is not fatal', async () => {
  const previous = globalThis.AudioContext
  const previousWebkit = globalThis.webkitAudioContext
  delete globalThis.AudioContext
  delete globalThis.webkitAudioContext
  try {
    const { mounted, comboFace } = mountCombo({ config: { sound: true }, combo: { combo: 9, tool: 'bash' } })
    await settle()
    comboFace.set({ combo: 10, tool: 'bash' })
    mounted.update()
    assert.ok(hud(mounted), 'the HUD still paints without an audio stack')
  } finally {
    globalThis.AudioContext = previous
    if (previousWebkit !== undefined) globalThis.webkitAudioContext = previousWebkit
  }
})

test('the HUD panel carries the sound controls, and 试听 auditions while sound is off', async () => {
  const audio = fakeAudio()
  const storage = fakeStorage()
  const previous = globalThis.AudioContext
  globalThis.AudioContext = audio.Ctor
  try {
    const fixture = mountCombo({ storage, config: { sound: false, soundFrom: 4, soundVolume: 0.5 }, combo: { combo: 2, tool: 'read' } })
    await settle()
    const setting = key => findAll(fixture.mounted, node => node.attributes?.['data-dsh-combo-setting'] === key)[0]

    openQuick(fixture.mounted, 'sound')
    const preview = setting('soundPreview')
    assert.ok(preview, 'the panel offers a 试听 control')
    preview.props.onClick()
    assert.equal(audio.played.length, 1, '试听 plays one blip even while the switch is off')
    assert.equal(audio.played[0].hz, 330, 'auditioned at the configured starting combo')

    setting('sound').props.onChange({ target: { checked: true } })
    fixture.mounted.update()
    fixture.comboFace.set({ combo: 3, tool: 'read' })
    fixture.mounted.update()
    assert.equal(audio.played.length, 1, 'below soundFrom stays silent')
    audio.advance()
    fixture.comboFace.set({ combo: 4, tool: 'read' })
    fixture.mounted.update()
    assert.equal(audio.played.length, 2, 'the crossing call beeps')
    assert.ok(storage.getItem('dsh-combo:appearance').includes('"sound":true'), 'the switch is kept locally')

    const reload = mountCombo({ storage, config: { sound: false, soundFrom: 4, soundVolume: 0.5 }, combo: { combo: 4, tool: 'read' } })
    await settle()
    reload.comboFace.set({ combo: 5, tool: 'read' })
    reload.mounted.update()
    assert.equal(audio.played.length, 3, 'the locally kept switch still beeps after a reload')
  } finally {
    globalThis.AudioContext = previous
  }
})

test('the configuration page appears only while the Host serves the namespace', async () => {
  const unserved = mountCombo({ form: fakeForm(), served: false, combo: { combo: 2, tool: 'read' } })
  await settle()
  assert.equal(unserved.settingsPage, null, 'no page while the namespace is unserved')

  const served = mountCombo({ form: fakeForm(), combo: { combo: 2, tool: 'read' } })
  await settle()
  assert.equal(typeof served.settingsPage, 'function', 'the page registers once the namespace is served')
  assert.ok(hud(served.mounted), 'the HUD keeps running either way')
})

test('the configuration page writes through the Host form and drops the local override', async () => {
  const storage = fakeStorage()
  storage.setItem('dsh-combo:appearance', JSON.stringify({ sound: false, scale: 1.5 }))
  const form = fakeForm({ value: { sound: false, soundFrom: 4, soundVolume: 0.5, enabled: true }, revision: 3 })
  const fixture = mountCombo({ storage, form, combo: { combo: 2, tool: 'read' } })
  await settle()
  const page = React.mount(React.createElement(fixture.settingsPage, { form }))
  const setting = key => page.all().filter(node => node.attributes?.['data-dsh-combo-setting'] === key)[0]

  chooseSection(page, 'sound')
  assert.equal(setting('sound').props.checked, false, 'the page shows the served value')
  assert.equal(setting('soundFrom').props.value, 4)
  setting('sound').props.onChange({ target: { checked: true } })
  assert.equal(form.writes.length, 0, 'editing keeps the change in the draft')
  await settingOf(page, 'save').props.onClick()
  await settle()
  page.update()

  assert.deepEqual(form.writes, [{ ops: [{ op: 'set', path: ['sound'], value: true }], revision: 3 }],
    'the write is revision-fenced and shaped as the Host expects')
  const notice = page.all().filter(node => node.attributes?.['data-dsh-combo-notice'] !== undefined)[0]
  assert.equal(notice.attributes['data-dsh-combo-notice'], 'ok')

  const previewBtn = setting('previewHud')
  assert.ok(previewBtn, 'settings page offers previewHud button')
  previewBtn.props.onClick()
  await settle()
  fixture.mounted.update()
  assert.ok(badge(fixture.mounted), 'previewHud activates HUD combo')

  const stored = JSON.parse(storage.getItem('dsh-combo:appearance'))
  assert.equal(Object.hasOwn(stored, 'sound'), false, 'a saved key leaves the per-browser quick tune')
  assert.equal(stored.scale, 1.5, 'other quick-tune keys stay')
})

test('the configuration page reports a refused write instead of pretending to save', async () => {
  const form = fakeForm({ value: { sound: false }, refuse: true })
  const fixture = mountCombo({ form, combo: { combo: 2, tool: 'read' } })
  await settle()
  const page = React.mount(React.createElement(fixture.settingsPage, { form }))
  const setting = key => page.all().filter(node => node.attributes?.['data-dsh-combo-setting'] === key)[0]

  chooseSection(page, 'sound')
  setting('sound').props.onChange({ target: { checked: true } })
  assert.equal(form.writes.length, 0, 'editing keeps the change in the draft')
  await settingOf(page, 'save').props.onClick()
  await settle()
  page.update()
  assert.equal(setting('sound').props.checked, true, 'the refused draft stays editable')
  const notice = page.all().filter(node => node.attributes?.['data-dsh-combo-notice'] !== undefined)[0]
  assert.equal(notice.attributes['data-dsh-combo-notice'], 'error')
})

test('the configuration page splits the excluded-tool list into an array', async () => {
  const form = fakeForm({ value: { excludeTools: [] } })
  const fixture = mountCombo({ form, combo: { combo: 2, tool: 'read' } })
  await settle()
  const page = React.mount(React.createElement(fixture.settingsPage, { form }))
  const setting = key => page.all().filter(node => node.attributes?.['data-dsh-combo-setting'] === key)[0]

  setting('excludeTools').props.onChange({ target: { value: 'todo_write, Bash，edit bash' } })
  await settingOf(page, 'save').props.onClick()
  await settle()
  assert.deepEqual(form.writes.at(-1).ops, [{
    op: 'set',
    path: ['excludeTools'],
    value: ['todo_write', 'bash', 'edit'],
  }])
})

test('profile and browser settings use shared categories without mounting inactive controls', async () => {
  const form = fakeForm({ value: { enabled: true, sound: false, soundTheme: 'blip', comboMode: 'hybrid' } })
  const fixture = mountCombo({ form, combo: { combo: 2, tool: 'read' } })
  await settle()

  assert.equal(settingOf(fixture.mounted, 'sound'), undefined, 'closed quick panel mounts no controls')
  openQuick(fixture.mounted, 'sound')
  assert.ok(settingOf(fixture.mounted, 'sound'))
  assert.equal(settingOf(fixture.mounted, 'excludeTools'), undefined, 'profile scoring is absent from quick tune')

  const page = React.mount(React.createElement(fixture.settingsPage, { form }))
  assert.ok(settingOf(page, 'enabled'))
  assert.equal(settingOf(page, 'sound'), undefined, 'only the selected category mounts')
  assert.ok(page.find(node => node.props?.className === 'dsh-combo-simulator'))
  chooseSection(page, 'sound')
  assert.ok(settingOf(page, 'sound'))
  assert.ok(settingOf(page, 'enabled'), 'the page-wide HUD switch is available in every category')
  assert.equal(settingOf(page, 'excludeTools'), undefined, 'inactive scoring controls stay unmounted')
  settingOf(page, 'enabled').props.onChange({ target: { checked: false } })
  chooseSection(page, 'appearance')
  assert.equal(settingOf(page, 'enabled').props.checked, false, 'switch follows the draft across categories')
  settingOf(page, 'discard').props.onClick()
  assert.equal(settingOf(page, 'enabled').props.checked, true)
  assert.equal(form.writes.length, 0)

  const summary = React.mount(React.createElement(fixture.settingsPage, { form, view: 'summary' }))
  assert.ok(summary.find(node => ownText(node).includes('连击计数')))
})

test('the standalone settings slot owns its styles and previews a selected score without editing the profile', () => {
  const form = fakeForm({ writable: false })
  const fixture = mountCombo({ form })
  const page = React.mount(React.createElement(fixture.settingsPage, { form }))

  assert.ok(page.find(node => node.type === 'style' && node.attributes['data-dsh-combo-style'] !== undefined))
  assert.equal(settingOf(page, 'enabled').props.disabled, true)
  page.find(node => node.type === 'select' && node.props.value === 24).props.onChange({ target: { value: '1000000' } })
  assert.ok(page.find(node => node.attributes?.['data-dsh-combo-badge'] === 'rainbow'))
  assert.ok(page.find(node => ownText(node) === '1M'))
  assert.equal(settingOf(page, 'save').props.disabled, true)
  assert.equal(form.writes.length, 0)
})

test('config controls placement, the tool name and particles', async () => {
  const { mounted, comboFace } = mountCombo({
    config: { showToolName: false, animation: 'off', position: 'bottom-left' },
    combo: { combo: 30, tool: 'bash' },
  })
  await settle()
  const container = hud(mounted)
  assert.equal(badge(mounted).style.animation, 'none', 'animation: off drops the pop')
  assert.equal(container.style.left, '18px')
  assert.equal(container.style.right, 'auto')
  assert.equal(container.style.bottom.startsWith('calc(18px'), true, 'bottom-left docks to the lower corner')
  assert.equal(toolLabel(mounted), undefined, 'showToolName false hides the tool')
  comboFace.set({ combo: 31, tool: 'bash' })
  mounted.update()
  assert.equal(burst(mounted).length, 0, 'animation: off drops particles')
})

test('spark bursts start on each tool call and grow with combo tier', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 1, tool: 'read' } })
  await settle()
  comboFace.set({ combo: 19, tool: 'read' })
  mounted.update()
  assert.equal(sparks(mounted).length, 13, 'the warm tier gets a light burst')
  comboFace.set({ combo: 20, tool: 'read' })
  mounted.update()
  assert.equal(sparks(mounted).length, 17, 'the hot tier gets a denser burst')
})

test('the HUD never swallows clicks, but its pin control accepts them', async () => {
  const { mounted } = mountCombo({ combo: { combo: 4, tool: 'read' } })
  await settle()
  assert.equal(hud(mounted).style.pointerEvents, 'none')
  assert.equal(pinButton(mounted).style.pointerEvents, 'auto')
})

test('enabled: false renders nothing even at a high combo', async () => {
  const { mounted } = mountCombo({ config: { enabled: false }, combo: { combo: 42, tool: 'bash' } })
  await settle()
  assert.equal(hud(mounted), undefined)
})

test('the HUD falls back to defaults when the config route fails', async () => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('offline') }
  let mounted = null
  let comboFace = null
  try {
    ({ mounted, comboFace } = mountCombo({ combo: { combo: 0, tool: '' } }))
    await settle()
  } finally {
    globalThis.fetch = previousFetch
  }
  comboFace.set({ combo: 3, tool: 'read' })
  mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo'], 'calm', 'defaults keep the HUD alive')
  assert.equal(nestedText(badge(mounted)), '3×')
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo-ghost'], 'true', 'defaults still offer the finished run')
})


test('presets switch immediately, preserve the score and survive a reload', async () => {
  const storage = fakeStorage()
  const { mounted, comboFace } = mountCombo({ storage, combo: { combo: 7, tool: 'read' } })
  await settle()
  const selector = () => findAll(mounted, node => node.attributes?.['data-dsh-combo-preset-select'] !== undefined)[0]
  for (const preset of ['particles', 'fireworks', 'slash', 'aura', 'glitch']) {
    selector().props.onChange({ target: { value: preset } })
    mounted.update()
    assert.equal(hud(mounted).attributes['data-dsh-combo-preset'], preset)
    assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '7')
    assert.equal(burst(mounted)[0].attributes['data-dsh-combo-effect'], preset)
  }
  selector().props.onChange({ target: { value: 'slash' } })
  mounted.update()
  comboFace.set({ combo: 8, tool: 'bash' })
  mounted.update()
  assert.equal(burst(mounted)[0].attributes['data-dsh-combo-effect'], 'slash')
  const reload = mountCombo({ storage, combo: { combo: 8, tool: 'bash' } })
  await settle()
  assert.equal(hud(reload.mounted).attributes['data-dsh-combo-preset'], 'slash')
})

test('config selects the default preset and ignores corrupt saved preferences', async () => {
  const storage = fakeStorage()
  storage.setItem('dsh-combo:preset', 'invalid')
  const { mounted, comboFace } = mountCombo({ storage, config: { preset: 'fireworks', particles: false }, combo: { combo: 7, tool: 'read' } })
  await settle()
  assert.equal(hud(mounted).attributes['data-dsh-combo-preset'], 'fireworks')
  const selector = findAll(mounted, node => node.attributes?.['data-dsh-combo-preset-select'] !== undefined)[0]
  selector.props.onChange({ target: { value: 'flames' } })
  mounted.update()
  comboFace.set({ combo: 8, tool: 'read' })
  mounted.update()
  assert.equal(burst(mounted).length, 0, 'particles: false also suppresses preset previews')
})


test('countdown refills on calls, retains its deadline on preset and appearance changes', async () => {
  const { mounted, comboFace } = mountCombo({ config: { timerMs: 2000 }, combo: { combo: 0, tool: '' } })
  await settle()
  const bar = () => findAll(mounted, node => node.attributes?.['data-dsh-combo-bar'] !== undefined)[0]
  const setting = key => findAll(mounted, node => node.attributes?.['data-dsh-combo-setting'] === key)[0]
  const at = Date.now()
  comboFace.set({ combo: 1, tool: 'read', changedAt: at })
  mounted.update()
  assert.equal(bar().attributes['data-dsh-combo-timer-start'], at)
  assert.equal(bar().style.animation, 'dshcombo-countdown 2000ms linear forwards')
  await wait(20)
  const selector = findAll(mounted, node => node.attributes?.['data-dsh-combo-preset-select'] !== undefined)[0]
  selector.props.onChange({ target: { value: 'fireworks' } })
  mounted.update()
  assert.equal(bar().attributes['data-dsh-combo-timer-start'], at, 'preset preview must not refill the timer')
  const delay = bar().style.animationDelay
  openQuick(mounted)
  setting('glow').props.onChange({ target: { value: '1.5' } })
  mounted.update()
  assert.equal(bar().style.animationDelay, delay, 'a running animation must not subtract elapsed time twice')
  const next = Date.now()
  comboFace.set({ combo: 2, tool: 'bash', changedAt: next })
  mounted.update()
  assert.equal(bar().attributes['data-dsh-combo-timer-start'], next)
  setting('showTimer').props.onChange({ target: { checked: false } })
  mounted.update()
  assert.equal(bar(), undefined)
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '2')
})

test('power threshold and frequency gate effects without changing the count', async () => {
  const { mounted, comboFace } = mountCombo({ config: { powerThreshold: 5, effectFrequency: 2 }, combo: { combo: 0, tool: '' } })
  await settle()
  for (const score of [1, 2, 3, 4, 5]) { comboFace.set({ combo: score, tool: 'read' }); mounted.update() }
  assert.equal(burst(mounted).length, 0)
  comboFace.set({ combo: 6, tool: 'read' }); mounted.update()
  assert.equal(burst(mounted).length, 1)
  comboFace.set({ combo: 9, tool: 'read' }); mounted.update()
  assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '9', 'batched calls still count fully')
  assert.equal(burst(mounted).length, 1, 'a jump crossing a frequency boundary triggers an effect')
})

test('appearance settings persist and resetting restores host defaults', async () => {
  const storage = fakeStorage()
  const fixture = mountCombo({ storage, combo: { combo: 7, tool: 'read' } })
  await settle()
  const setting = key => findAll(fixture.mounted, node => node.attributes?.['data-dsh-combo-setting'] === key)[0]
  openQuick(fixture.mounted, 'effects')
  setting('particleCount').props.onChange({ target: { value: '32' } })
  chooseSection(fixture.mounted, 'appearance')
  fixture.mounted.find(node => node.props?.['aria-label'] === '强调色').props.onChange({ target: { value: '#ab1256' } })
  fixture.mounted.update()
  const reload = mountCombo({ storage, combo: { combo: 7, tool: 'read' } })
  await settle()
  reload.comboFace.set({ combo: 8, tool: 'read' }); reload.mounted.update()
  assert.equal(sparks(reload.mounted).length, 32)
  assert.equal(sparks(reload.mounted)[1].style.background, '#ab1256')
  openQuick(reload.mounted)
  const reset = reload.mounted.find(node => node.type === 'button' && ownText(node) === '清除本地调整')
  reset.props.onClick(); reload.mounted.update()
  reload.comboFace.set({ combo: 9, tool: 'read' }); reload.mounted.update()
  assert.equal(sparks(reload.mounted).length, 10)
  assert.equal(storage.getItem('dsh-combo:appearance'), null)
})

test('restoring an old conversation uses its original countdown timestamp', async () => {
  const at = Date.now() - 10000
  const { mounted } = mountCombo({ config: { timerMs: 2000, animation: 'off' }, combo: { combo: 7, tool: 'read', changedAt: at } })
  await settle()
  const bar = findAll(mounted, node => node.attributes?.['data-dsh-combo-bar'] !== undefined)[0]
  assert.equal(bar.style.animationDelay, '-2000ms', 'a stale combo must not get a new full timer')
  assert.equal(bar.style.animation, 'dshcombo-countdown 2000ms linear forwards', 'functional timer remains when feedback motion is off')
})


test('all presets color the number, bar and particles by combo count', async () => {
  for (const preset of ['particles', 'fireworks', 'slash', 'aura', 'glitch']) {
    const { mounted, comboFace } = mountCombo({ config: { preset }, combo: { combo: 8, tool: 'read' } })
    await settle()
    const colors = []
    for (const [score, color] of [[9, '#9be779'], [10, '#b9ee72'], [20, '#ffd968'], [50, '#ff936b']]) {
      comboFace.set({ combo: score, tool: '思考' })
      mounted.update()
      assert.equal(badge(mounted).style.color, color)
      const bar = findAll(mounted, node => node.attributes?.['data-dsh-combo-bar'] !== undefined)[0]
      assert.equal(bar.style.background, color)
      const burst = findAll(mounted, node => node.attributes?.['data-dsh-combo-burst'] !== undefined)[0]
      assert.ok(burst.children.some(node => node.style?.background === color))
      colors.push(color)
    }
    assert.equal(new Set(colors).size, 4)
  }
})

test('explicit color overrides remain stable across combo tiers', async () => {
  const { mounted, comboFace } = mountCombo({ config: { numberColor: '#abcdef', accentColor: '#123456' }, combo: { combo: 9, tool: 'read' } })
  await settle()
  comboFace.set({ combo: 50, tool: '思考' })
  mounted.update()
  assert.equal(badge(mounted).style.color, '#abcdef')
  const bar = findAll(mounted, node => node.attributes?.['data-dsh-combo-bar'] !== undefined)[0]
  assert.equal(bar.style.background, '#abcdef')
  assert.ok(bar.style.boxShadow.includes('#123456'))
})

test('locked audio never queues automatic hits for later playback', async () => {
  const audio = fakeAudio('suspended')
  const previous = globalThis.AudioContext
  globalThis.AudioContext = audio.Ctor
  try {
    const { mounted, comboFace } = mountCombo({ config: { sound: true, soundFrom: 0 }, combo: { combo: 0, tool: '' } })
    await settle()
    comboFace.set({ combo: 1, tool: '思考' })
    mounted.update()
    assert.equal(audio.played.length, 0)
    audio.contexts[0].state = 'running'
    comboFace.set({ combo: 2, tool: 'read' })
    mounted.update()
    assert.equal(audio.played.length, 1, 'only the new hit plays after unlocking')
  } finally { globalThis.AudioContext = previous }
})

test('streaming assistant chunks increment combo in real time and show "输出"', async () => {
  const { mounted, eventSource } = mountCombo()
  await settle()
  assert.equal(hud(mounted), undefined, 'starts idle')

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 1000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'Hello' },
      },
    },
  })
  mounted.update()

  assert.ok(hud(mounted), 'HUD appears on stream chunk')
  assert.equal(nestedText(badge(mounted)), '1×')
  assert.equal(ownText(toolLabel(mounted)), '输出')

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 1050,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: ' world from DSH' },
      },
    },
  })
  mounted.update()

  assert.equal(nestedText(badge(mounted)), '4×')
})

test('streaming reasoning chunks increment combo and label with "思考"', async () => {
  const { mounted, eventSource } = mountCombo()
  await settle()

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 2000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'reasoning-delta', text: '让我先思考一下这个问题' },
      },
    },
  })
  mounted.update()

  assert.ok(hud(mounted))
  assert.equal(nestedText(badge(mounted)), '11×')
  assert.equal(ownText(toolLabel(mounted)), '思考')
})

test('streaming tool-call-delta shows tool name and counts argument tokens', async () => {
  const { mounted, eventSource } = mountCombo()
  await settle()

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 3000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'tool-call-delta', name: 'bash', argumentsDelta: 'npm test' },
      },
    },
  })
  mounted.update()

  assert.ok(hud(mounted))
  assert.equal(ownText(toolLabel(mounted)), 'bash')
  assert.equal(nestedText(badge(mounted)), '2×')
})

test('tool/call event in eventSource adds combo and shows tool name', async () => {
  const { mounted, eventSource } = mountCombo()
  await settle()

  eventSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 4000,
      data: { name: 'grep' },
    },
  })
  mounted.update()

  assert.ok(hud(mounted))
  assert.equal(ownText(toolLabel(mounted)), 'grep')
  assert.equal(nestedText(badge(mounted)), '1×')
})

test('turn/start resets stream combo for the fresh turn', async () => {
  const { mounted, eventSource } = mountCombo()
  await settle()

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 5000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'Done' },
      },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '1×')

  eventSource.append({
    type: 'durable',
    event: {
      type: 'turn/start',
      time: 5100,
      data: {},
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, 'fresh turn resets to 0 and hides HUD')
})

test('tokensPerCombo config ratio batches tokens', async () => {
  const { mounted, eventSource } = mountCombo({ config: { tokensPerCombo: 5 } })
  await settle()

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 6000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'one two three' },
      },
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, '3 tokens < 5 tokensPerCombo yields 0 combo')

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 6050,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'four five six seven eight nine ten' },
      },
    },
  })
  mounted.update()
  assert.ok(hud(mounted))
  assert.equal(nestedText(badge(mounted)), '2×')
})

test('comboMode: "tools" ignores streaming chunks and only counts tool calls', async () => {
  const { mounted, eventSource } = mountCombo({ config: { comboMode: 'tools' } })
  await settle()

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 7000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'Hello streaming token world' },
      },
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, 'tools mode ignores live streaming tokens')

  eventSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 7100,
      data: { name: 'bash' },
    },
  })
  mounted.update()
  assert.ok(hud(mounted), 'tool calls still increment in tools mode')
  assert.equal(nestedText(badge(mounted)), '1×')
  assert.equal(ownText(toolLabel(mounted)), 'bash')
})

test('comboMode: "tokens" counts stream chunks but ignores tool/call events', async () => {
  const { mounted, eventSource } = mountCombo({ config: { comboMode: 'tokens' } })
  await settle()

  eventSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 8000,
      data: { name: 'edit' },
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, 'tokens mode ignores tool/call events')

  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 8100,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'token hit' },
      },
    },
  })
  mounted.update()
  assert.ok(hud(mounted), 'stream tokens increment in tokens mode')
  assert.equal(nestedText(badge(mounted)), '2×')
})

test('presets slash, aura, and glitch render distinctive structural burst elements', async () => {
  // 1. Slash preset renders laser beam and cross flash
  const slashFixture = mountCombo({ config: { preset: 'slash' }, combo: { combo: 0, tool: '' } })
  await settle()
  slashFixture.comboFace.set({ combo: 1, tool: 'bash' })
  slashFixture.mounted.update()
  const slashBurst = burst(slashFixture.mounted)[0]
  assert.ok(slashBurst, 'slash burst rendered')
  assert.equal(slashBurst.attributes['data-dsh-combo-effect'], 'slash')
  const slashBeam = findAll(slashFixture.mounted, c => c.style?.animation?.includes('dshcombo-slash-beam'))[0]
  assert.ok(slashBeam, 'slash preset renders blade beam')
  const slashFlash = findAll(slashFixture.mounted, c => c.style?.animation?.includes('dshcombo-cross-flash'))[0]
  assert.ok(slashFlash, 'slash preset renders cross flash')

  // 2. Aura preset renders plasma aura pulse
  const auraFixture = mountCombo({ config: { preset: 'aura' }, combo: { combo: 0, tool: '' } })
  await settle()
  auraFixture.comboFace.set({ combo: 1, tool: 'bash' })
  auraFixture.mounted.update()
  const auraBurst = burst(auraFixture.mounted)[0]
  assert.ok(auraBurst, 'aura burst rendered')
  assert.equal(auraBurst.attributes['data-dsh-combo-effect'], 'aura')
  const auraPulse = findAll(auraFixture.mounted, c => c.style?.animation?.includes('dshcombo-aura-pulse'))[0]
  assert.ok(auraPulse, 'aura preset renders billowing aura pulse')

  // 3. Glitch preset renders chromatic slice tear lines
  const glitchFixture = mountCombo({ config: { preset: 'glitch' }, combo: { combo: 0, tool: '' } })
  await settle()
  glitchFixture.comboFace.set({ combo: 1, tool: 'bash' })
  glitchFixture.mounted.update()
  const glitchBurst = burst(glitchFixture.mounted)[0]
  assert.ok(glitchBurst, 'glitch burst rendered')
  assert.equal(glitchBurst.attributes['data-dsh-combo-effect'], 'glitch')
  const glitchSlices = findAll(glitchFixture.mounted, c => c.style?.animation?.includes('dshcombo-glitch-slice'))
  assert.equal(glitchSlices.length, 2, 'glitch preset renders dual chromatic slices')
})

test('color themes dynamically alter badge and progress bar palette', async () => {
  for (const [theme, expectedColorAt10] of [
    ['cyberpunk', '#38bdf8'],
    ['sunset', '#f59e0b'],
    ['matrix', '#22c55e'],
    ['frost', '#38bdf8'],
  ]) {
    const { mounted, comboFace } = mountCombo({ config: { colorTheme: theme }, combo: { combo: 10, tool: '思考' } })
    await settle()
    assert.equal(badge(mounted).style.color, expectedColorAt10, `theme ${theme} colors badge`)
    const bar = findAll(mounted, node => node.attributes?.['data-dsh-combo-bar'] !== undefined)[0]
    assert.equal(bar.style.background, expectedColorAt10, `theme ${theme} colors countdown bar`)
  }
})

test('idle reset presets remain a draft until saving to the profile', async () => {
  const form = fakeForm({ value: { expireMs: 0 } })
  const fixture = mountCombo({ form, combo: { combo: 10, tool: 'read' } })
  await settle()
  const page = React.mount(React.createElement(fixture.settingsPage, { form }))
  assert.equal(settingOf(page, 'expireMs').props.value, 0)
  assert.equal(settingOf(page, 'expireMs').props['aria-valuetext'], '随回合重置')
  page.find(node => node.attributes?.['data-idle-preset'] === 10000).props.onClick()
  assert.equal(form.writes.length, 0)
  await settingOf(page, 'save').props.onClick()
  assert.deepEqual(form.writes.at(-1).ops, [{ op: 'set', path: ['expireMs'], value: 10000 }])
})

test('a refused reset retains settings and browser overrides for retry', async () => {
  const storage = fakeStorage()
  storage.setItem('dsh-combo:preset', 'slash')
  const form = fakeForm({ value: { preset: 'aura' }, base: { preset: 'particles' }, user: { preset: 'aura' }, refuse: true })
  const fixture = mountCombo({ form, storage })
  const page = React.mount(React.createElement(fixture.settingsPage, { form }))
  settingOf(page, 'resetAll').props.onClick()
  await settingOf(page, 'save').props.onClick()
  assert.deepEqual(form.writes[0].ops, [{ op: 'unset', path: ['preset'] }])
  assert.equal(storage.getItem('dsh-combo:preset'), 'slash')
  assert.equal(form.getSnapshot().value.preset, 'aura')
  assert.equal(settingOf(page, 'save').props.disabled, false)
  assert.ok(page.find(node => node.attributes?.['data-dsh-combo-notice'] === 'error'))
})

test('a revision conflict keeps the draft and fences its retry against the new revision', async () => {
  const form = fakeForm({ value: { enabled: true, excludeTools: [] }, revision: 7 })
  const { settingsPage } = mountCombo({ form })
  const page = React.mount(React.createElement(settingsPage, { form }))
  settingOf(page, 'excludeTools').props.onChange({ target: { value: 'Read' } })
  form.replace({ value: { enabled: false, excludeTools: [] }, revision: 8 })
  await settingOf(page, 'save').props.onClick()
  assert.ok(page.find(node => node.attributes?.['data-dsh-combo-notice'] === 'error'))
  assert.equal(settingOf(page, 'excludeTools').props.value, 'Read')
  await settingOf(page, 'save').props.onClick()
  assert.deepEqual(form.writes.map((write) => write.revision), [7, 8])
  assert.deepEqual(form.getSnapshot().value, { enabled: false, excludeTools: ['read'] })
})

test('token-only feedback settles at turn end and cannot carry into the next session', async () => {
  const { mounted, eventSource, current } = mountCombo({ config: { comboMode: 'tokens', pinPromptMs: 0 } })
  await settle()
  eventSource.append({ type: 'transient', event: { type: 'assistant/live-chunk', time: Date.now(),
    data: { chunk: { type: 'text-delta', text: 'live test stream' } },
  } })
  mounted.update()
  assert.ok(hud(mounted))
  eventSource.append({ type: 'durable', event: { type: 'turn/end', time: Date.now(), data: {} } })
  mounted.update()
  assert.equal(hud(mounted), undefined)
  current.activate('other')
  mounted.update()
  assert.equal(hud(mounted), undefined)
})

test('reduced motion avoids mounting the particle burst and leaves the count visible', async () => {
  const previous = globalThis.matchMedia
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  try {
    const { mounted, comboFace } = mountCombo({ config: { animation: 'strong' } })
    await settle()
    comboFace.set({ combo: 16, tool: 'read' })
    mounted.update()
    assert.equal(hud(mounted).attributes['data-dsh-combo-score'], '16')
    assert.equal(badge(mounted).style.animation, 'none')
    assert.equal(burst(mounted).length, 0)
  } finally {
    if (previous) globalThis.matchMedia = previous
    else delete globalThis.matchMedia
  }
})

test('switching sound theme preserves active combo count', async () => {
  const storage = fakeStorage()
  const fixture = mountCombo({ storage, combo: { combo: 15, tool: '思考' } })
  await settle()

  assert.equal(hud(fixture.mounted).attributes['data-dsh-combo-score'], '15', 'initial combo is 15')

  // Switch sound theme via quick tune
  openQuick(fixture.mounted, 'sound')
  settingOf(fixture.mounted, 'soundTheme').props.onChange({ target: { value: 'keyboard' } })
  fixture.mounted.update()

  assert.equal(hud(fixture.mounted).attributes['data-dsh-combo-score'], '15', 'combo remains 15 after switching sound theme')

  // Next tool call increments from 15 to 16 without resetting
  fixture.comboFace.set({ combo: 16, tool: 'bash' })
  fixture.mounted.update()
  assert.equal(hud(fixture.mounted).attributes['data-dsh-combo-score'], '16', 'subsequent call continues accumulated combo')
})

test('innovative features: critical hits, milestones, recap cards, and screen vignette', async () => {
  const { mounted, comboFace } = mountCombo({
    config: { screenVignette: true, recapCard: true, showCrit: true, showMilestones: true },
    combo: { combo: 0, tool: '' },
  })
  await settle()
  comboFace.set({ combo: 1, tool: 'bash' })
  mounted.update()
  assert.equal(ownText(toolLabel(mounted)), 'bash', 'renders original tool name directly')

  // 1. Critical hit (+3 or higher burst)
  comboFace.set({ combo: 5, tool: 'edit' })
  mounted.update()
  assert.ok(findAll(mounted, node => ownText(node) === 'CRIT!').length > 0, 'shows CRIT! badge on delta >= 3')

  // 2. Milestone title trigger at milestone threshold (e.g. 10x, 20x)
  comboFace.set({ combo: 20, tool: 'write' })
  mounted.update()
  const milestoneTag = findAll(mounted, node => node.attributes?.['data-dsh-combo-milestone'] !== undefined)[0]
  assert.ok(milestoneTag, 'triggers milestone badge on reaching milestone threshold')
  assert.ok(ownText(milestoneTag).includes('IGNITION'), 'milestone tag carries milestone title')

  // 3. High-combo screen edge ambient vignette
  comboFace.set({ combo: 35, tool: 'read' })
  mounted.update()
  const vignette = findAll(mounted, node => node.attributes?.['data-dsh-combo-vignette'] !== undefined)[0]
  assert.ok(vignette, 'renders screen vignette when streak >= 10 and screenVignette is true')

  // 4. Post-turn recap card on run settlement
  comboFace.set({ combo: 0, tool: '' })
  mounted.update()
  const recap = findAll(mounted, node => node.attributes?.['data-dsh-combo-recap'] !== undefined)[0]
  assert.ok(recap, 'turn completion presents recap card')
  assert.ok(['S', 'SS', 'SSS', 'A'].includes(recap.attributes['data-dsh-combo-recap']), 'recap presents grade')
  assert.ok(mounted.all().some(node => ownText(node)?.includes('回合战报结算')), 'recap presents Chinese title')
})

test('ScreenVignette hex color parsing handles RGB components with zero correctly', async () => {
  const { mounted, comboFace } = mountCombo({
    config: { screenVignette: true, accentColor: '#ff0000' },
    combo: { combo: 0, tool: '' },
  })
  await settle()
  comboFace.set({ combo: 25, tool: 'bash' })
  mounted.update()
  const vignette = findAll(mounted, node => node.attributes?.['data-dsh-combo-vignette'] !== undefined)[0]
  assert.ok(vignette, 'renders vignette')
  const bg = vignette.style?.background || ''
  assert.ok(bg.includes('255, 0, 0'), `background contains parsed red RGB 255, 0, 0 (got: ${bg})`)
  assert.ok(!bg.includes('255, 185, 129'), 'does not corrupt 0-components into default 185 or 129')
})

test('subagent outputs are included in active parent combo when spawned', async () => {
  const { mounted, eventSource, eventSourceOf } = mountCombo()
  await settle()

  // 1. Parent starts turn and outputs some tokens
  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 1000,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'text-delta', text: 'Delegating to worker' },
      },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '3×')

  // 2. Parent calls subagent and logs subagent/catalog fact
  eventSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 1100,
      data: { name: 'subagent' },
    },
  })
  eventSource.append({
    type: 'durable',
    event: {
      type: 'subagent/catalog',
      time: 1110,
      data: { childId: 'child-session-1', label: 'worker' },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '4×')
  assert.equal(ownText(toolLabel(mounted)), 'subagent')

  // 3. Child session streams reasoning chunks
  const childSource = eventSourceOf('child-session-1')
  childSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 1200,
      data: {
        turn: 1, step: 1,
        chunk: { type: 'reasoning-delta', text: 'Analyzing code' },
      },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '6×', 'child tokens add directly to active combo')
  assert.equal(ownText(toolLabel(mounted)), 'worker: 思考', 'child reasoning displays formatted label')

  // 4. Child session calls a tool (e.g. bash)
  childSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 1300,
      data: { name: 'bash' },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '7×', 'child tool call increments active combo')
  assert.equal(ownText(toolLabel(mounted)), 'worker: bash', 'child tool call displays worker: bash')

  // 5. Child session finishes its turn - must NOT reset parent combo!
  childSource.append({
    type: 'durable',
    event: {
      type: 'turn/end',
      time: 1400,
      data: { turn: 1 },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '7×', 'child turn/end keeps active combo intact')

  // 6. Parent resumes output and finishes
  eventSource.append({
    type: 'transient',
    event: {
      type: 'assistant/live-chunk',
      time: 1500,
      data: {
        turn: 1, step: 2,
        chunk: { type: 'text-delta', text: 'Done' },
      },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '8×', 'parent continues combo seamlessly')
  assert.equal(ownText(toolLabel(mounted)), '输出')
})

test('subagent discovery via sessions.list attaches to child events', async () => {
  const { mounted, eventSource, eventSourceOf, list } = mountCombo()
  await settle()

  // Simulate subagent discovery via sessions.list snapshot
  list.set({
    ids: ['session-1', 'child-2'],
    byId: {
      'session-1': { id: 'session-1' },
      'child-2': { id: 'child-2', parentId: 'session-1', label: 'researcher', running: true },
    },
    phase: 'ready',
    projectionsBySession: {},
  })
  mounted.update()

  const childSource = eventSourceOf('child-2')
  childSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 2000,
      data: { name: 'web_search' },
    },
  })
  mounted.update()

  assert.ok(hud(mounted))
  assert.equal(nestedText(badge(mounted)), '1×')
  assert.equal(ownText(toolLabel(mounted)), 'researcher: web_search')
})

test('includeSubagents: false ignores subagent events', async () => {
  const { mounted, eventSource, eventSourceOf } = mountCombo({
    config: { includeSubagents: false },
  })
  await settle()

  eventSource.append({
    type: 'durable',
    event: {
      type: 'subagent/catalog',
      time: 3000,
      data: { childId: 'child-ignored', label: 'ignored' },
    },
  })
  mounted.update()

  const childSource = eventSourceOf('child-ignored')
  childSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 3100,
      data: { name: 'bash' },
    },
  })
  mounted.update()

  assert.equal(hud(mounted), undefined, 'subagent output is ignored when includeSubagents is false')
})

test('parent turn/start resets combo and clears previous child subscriptions', async () => {
  const { mounted, eventSource, eventSourceOf } = mountCombo()
  await settle()

  eventSource.append({
    type: 'durable',
    event: {
      type: 'subagent/catalog',
      time: 4000,
      data: { childId: 'child-prev', label: 'prev-child' },
    },
  })
  const prevChildSource = eventSourceOf('child-prev')
  prevChildSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 4050,
      data: { name: 'read' },
    },
  })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '1×')

  // Parent starts a brand new turn
  eventSource.append({
    type: 'durable',
    event: {
      type: 'turn/start',
      time: 4100,
      data: { turn: 2 },
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, 'parent turn/start resets combo to 0')

  // Old child firing now should not raise the fresh turn
  prevChildSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 4200,
      data: { name: 'grep' },
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, 'previous turn child is disconnected after parent turn/start')
})

test('plugin registers Cordis effect for audio and gesture cleanup', () => {
  const { appliedEffects } = mountCombo()
  const audioCleanup = appliedEffects.find(e => e.label === 'dsh-combo: audio and gesture cleanup')
  assert.ok(audioCleanup, 'plugin must register audio and gesture cleanup effect with Cordis')
})

test('subagent retain reference is safely released if parent resets before retain resolves', async () => {
  let resolveReady
  const slowReady = new Promise(resolve => { resolveReady = resolve })
  let releaseCalled = false

  const { mounted, eventSource, eventSourceOf } = mountCombo({
    retain: (childId) => ({
      childId,
      ready: slowReady,
      release: () => { releaseCalled = true },
    }),
  })
  await settle()

  // 1. Discover child while retain is still pending in flight
  eventSource.append({
    type: 'durable',
    event: {
      type: 'subagent/catalog',
      time: 5000,
      data: { childId: 'child-slow', label: 'slow-worker' },
    },
  })
  mounted.update()

  // 2. Parent turn resets immediately before retain resolves
  eventSource.append({
    type: 'durable',
    event: {
      type: 'turn/start',
      time: 5050,
      data: { turn: 2 },
    },
  })
  mounted.update()
  assert.equal(releaseCalled, true, 'retain release must be called when child is cleared')

  // 3. Now slow ready finally resolves
  resolveReady({
    eventSource: eventSourceOf('child-slow'),
  })
  await settle()

  // Child emits events now - must be ignored because it was already disposed
  const childSource = eventSourceOf('child-slow')
  childSource.append({
    type: 'durable',
    event: {
      type: 'tool/call',
      time: 5100,
      data: { name: 'bash' },
    },
  })
  mounted.update()
  assert.equal(hud(mounted), undefined, 'events after cancelled retain must not attach')
})

test('client registers localized strings as an owned effect and declares its slot locale', () => {
  let dictionary
  let unregister = 0
  const effects = []
  const registrations = []
  const { module } = mountCombo()
  module.apply({
    sessions: {},
    uiSession: { adapter: { current: null } },
    slots: { inject: (_slot, callback) => callback(), register: options => registrations.push(options) },
    inject: (services, callback) => {
      if (services.includes('locale')) callback({
        effect: (setup) => effects.push(setup()),
        locale: { register: (namespace, dict) => {
          assert.equal(namespace, 'dsh-combo')
          dictionary = dict
          return () => { unregister += 1 }
        } },
      })
    },
  })
  assert.equal(registrations[0].locale, 'dsh-combo')
  assert.equal(dictionary.en['ui.thinking'], 'Thinking')
  assert.equal(dictionary.zh['ui.thinking'], '思考')
  assert.equal(dictionary.en.openFull, 'Open combo settings')
  effects[0]()
  assert.equal(unregister, 1)
})

test('combos >= 1M render metric abbreviation, rainbow tier, and cycling rainbow styles', async () => {
  const { mounted, comboFace } = mountCombo({ combo: { combo: 999999, tool: '思考' } })
  await settle()
  comboFace.set({ combo: 1000000, tool: '思考' })
  mounted.update()

  const root = hud(mounted)
  assert.equal(root.attributes['data-dsh-combo'], 'rainbow', 'combo 1,000,000 activates rainbow tier')
  assert.equal(root.attributes['data-dsh-combo-score'], '1000000')
  assert.equal(nestedText(badge(mounted)), '1M×', '1,000,000 displays as 1M×')

  const number = badge(mounted).children[0]
  assert.ok(number.style.backgroundImage?.includes('linear-gradient'), 'number uses rainbow gradient')
  assert.ok(number.style.animation?.includes('dshcombo-rainbow'), 'number has rainbow cycling animation')

  const bar = findAll(mounted, (node) => node.attributes?.['data-dsh-combo-bar'] !== undefined)[0]
  assert.ok(bar.style.background?.includes('linear-gradient'), 'countdown bar uses rainbow gradient')
  assert.ok(bar.style.animation?.includes('dshcombo-rainbow'), 'bar has rainbow animation')

  // Check 1.5M and 2B
  comboFace.set({ combo: 1500000, tool: '思考' })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '1.5M×')

  comboFace.set({ combo: 2000000000, tool: '思考' })
  mounted.update()
  assert.equal(nestedText(badge(mounted)), '2B×')
})

test('browser pacing settles pending tokens when a chunk and turn end are batched', async () => {
  const { mounted, eventSource } = mountCombo({ browserPacing: true, config: { comboMode: 'tokens', recapCard: true } })
  await settle()
  React.batch(() => eventSource.appendBatch([
    { event: { type: 'assistant/live-chunk', time: 1000, data: { chunk: { type: 'text-delta', text: Array(32).fill('word').join(' ') } } } },
    { event: { type: 'turn/end', time: 1001 } },
  ]))
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '32')
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-ghost'], 'true')
  assert.ok(findAll(mounted, node => node.attributes?.['data-dsh-combo-recap'] !== undefined)[0])
  pinButton(mounted).props.onClick()
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '32', 'pin keeps the complete finished run')
})

test('a pinned paced run settles once even if the host projection arrives later', async () => {
  const { mounted, eventSource, comboFace } = mountCombo({ browserPacing: true })
  await settle()
  eventSource.append({ event: { type: 'tool/call', time: 1000, data: { name: 'read' } } })
  comboFace.set({ combo: 1, tool: 'read', changedAt: 1000 })
  pinButton(mounted).props.onClick()
  React.batch(() => eventSource.appendBatch([
    { event: { type: 'assistant/live-chunk', time: 1001, data: { chunk: { type: 'text-delta', text: Array(32).fill('word').join(' ') } } } },
    { event: { type: 'turn/end', time: 1002 } },
  ]))
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '33')
  comboFace.set({ combo: 0, tool: '', changedAt: 1000 })
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '33', 'late host reset does not settle twice')
})

test('child projection updates render, and completed children stay excluded across parent turns and session switches', async () => {
  const { mounted, eventSource, current, list } = mountCombo({ config: { pinPromptMs: 0 } })
  await settle()
  const snapshots = (childCombo, newChild = false) => ({
    ids: ['session-1', 'child-old', ...(newChild ? ['child-new'] : [])],
    byId: { 'session-1': { id: 'session-1' }, 'child-old': { parentId: 'session-1' }, ...(newChild ? { 'child-new': { parentId: 'session-1' } } : {}) },
    projectionsBySession: { 'session-1': { values: { subagentCatalog: [{ id: 'child-old', mode: 'one-shot', createdAt: 1000 }, ...(newChild ? [{ id: 'child-new', mode: 'one-shot', createdAt: 1800 }] : [])] } }, 'child-old': { values: { dshCombo: { combo: childCombo, tool: 'read', changedAt: 1000 } } }, ...(newChild ? { 'child-new': { values: { dshCombo: { combo: 3, tool: 'bash', changedAt: 2000 } } } } : {}) },
  })
  list.set(snapshots(7))
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '7', 'list updates render without unrelated events')
  eventSource.append({ event: { type: 'turn/start', time: 1500 } })
  assert.equal(hud(mounted), undefined)
  current.activate('session-2')
  assert.equal(hud(mounted), undefined)
  current.activate('session-1')
  assert.equal(hud(mounted), undefined, 'old child stays excluded after switching back')
  list.set(snapshots(7, true))
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '3', 'new child still contributes in the current turn')
  const late = snapshots(7, true)
  late.byId['child-delayed'] = { parentId: 'session-1' }
  late.projectionsBySession['session-1'].values.subagentCatalog.push({ id: 'child-delayed', mode: 'one-shot', createdAt: 1000 })
  late.projectionsBySession['child-delayed'] = { values: { dshCombo: { combo: 9, tool: 'old', changedAt: 1200 } } }
  list.set(late)
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '3', 'a delayed old snapshot is excluded by its timestamp')
})

test('catalog creation time rejects a late old child even when its activity is newer than the parent turn', async () => {
  const { mounted, eventSource, eventSourceOf, list } = mountCombo({ config: { pinPromptMs: 0 } })
  await settle()
  eventSource.append({ event: { type: 'turn/start', time: 1500 } })
  const oldProjection = { values: { dshCombo: { combo: 9, tool: 'old', changedAt: 2000 } } }
  list.set({ ids: [], byId: { old: { parentId: 'session-1' } }, projectionsBySession: { old: oldProjection } })
  assert.equal(hud(mounted), undefined, 'wait for the catalog before accepting an unclassified child')
  const oldSource = eventSourceOf('old')
  list.set({
    ids: [], byId: { old: { parentId: 'session-1' }, fresh: { parentId: 'session-1' } },
    projectionsBySession: {
      'session-1': { values: { subagentCatalog: [
        { id: 'old', mode: 'one-shot', createdAt: 1000 },
        { id: 'fresh', mode: 'one-shot', createdAt: 1800 },
      ] } },
      old: oldProjection,
      fresh: { values: { dshCombo: { combo: 3, tool: 'new', changedAt: 2000 } } },
    },
  })
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '3')
  oldSource.append({ event: { type: 'tool/call', time: 2100, data: { name: 'old-tool' } } })
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '3', 'a late catalog also detaches the old event source')
})

test('send_message re-enables a known continuable child by name without inheriting its old projection', async () => {
  const { mounted, eventSource, eventSourceOf, list } = mountCombo({ config: { comboMode: 'hybrid', excludeTools: ['send_message'], pinPromptMs: 0 } })
  await settle()
  const snap = (count, changedAt) => ({ ids: [], byId: { child: { parentId: 'session-1' } }, projectionsBySession: {
    'session-1': { values: { subagentCatalog: [{ id: 'child', mode: 'continuable', name: 'worker', label: 'Worker', createdAt: 1000 }] } },
    child: { values: { dshCombo: { combo: count, tool: 'old', changedAt } } },
  } })
  list.set(snap(8, 1200))
  eventSource.append({ event: { type: 'turn/start', time: 1500 } })
  eventSource.append({ event: { type: 'tool/call', time: 1600, data: { name: 'send_message', arguments: '{"agent":"worker","message":"continue"}' } } })
  assert.equal(hud(mounted), undefined, 'the old run is not inherited after resuming')
  eventSourceOf('child').append({ event: { type: 'assistant/live-chunk', time: 1700, data: { chunk: { type: 'text-delta', text: 'new work' } } } })
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '2', 'resumed child contributes current output')
})

test('send_message re-enables a known continuable child by session id', async () => {
  const { mounted, eventSource, eventSourceOf, list } = mountCombo({ config: { comboMode: 'hybrid', excludeTools: ['send_message'], pinPromptMs: 0 } })
  await settle()
  list.set({ ids: [], byId: { child: { parentId: 'session-1' } }, projectionsBySession: {
    'session-1': { values: { subagentCatalog: [{ id: 'child', mode: 'continuable', name: 'worker', label: 'Worker', createdAt: 1000 }] } },
    child: { values: { dshCombo: { combo: 8, tool: 'old', changedAt: 1200 } } },
  } })
  eventSource.append({ event: { type: 'turn/start', time: 1500 } })
  eventSource.append({ event: { type: 'tool/call', time: 1600, data: { name: 'send_message', arguments: '{"agent":"child","message":"continue"}' } } })
  eventSourceOf('child').append({ event: { type: 'assistant/live-chunk', time: 1700, data: { chunk: { type: 'text-delta', text: 'continued' } } } })
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '1')
})

test('stream updates reuse the child catalog index and list changes rebuild it', async () => {
  let catalogReads = 0
  const byId = {}
  const projectionsBySession = {}
  const catalog = []
  for (let index = 0; index < 80; index += 1) {
    const id = `perf-child-${index}`
    const child = { mode: 'one-shot', createdAt: 2000 }
    Object.defineProperty(child, 'id', { enumerable: true, get: () => { catalogReads += 1; return id } })
    catalog.push(child)
    byId[id] = { parentId: 'session-1' }
    projectionsBySession[id] = { values: { dshCombo: { combo: 1, tool: 'read', changedAt: 2000 } } }
  }
  projectionsBySession['session-1'] = { values: { subagentCatalog: catalog } }
  const { mounted, eventSource, list } = mountCombo({ listSnapshot: { ids: [], byId, projectionsBySession } })
  await settle()
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '80')
  catalogReads = 0
  for (let index = 0; index < 10; index += 1) {
    eventSource.append({ event: { type: 'assistant/live-chunk', time: 3000 + index, data: { chunk: { type: 'text-delta', text: 'x' } } } })
  }
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '80')
  assert.ok(catalogReads <= 80, `stream updates should not repeatedly scan the unchanged catalog (read ${catalogReads} ids)`)

  const nextCatalog = [...catalog, { id: 'new-child', mode: 'one-shot', createdAt: 2000 }]
  const nextById = { ...byId, 'new-child': { parentId: 'session-1' } }
  const nextProjections = { ...projectionsBySession,
    'session-1': { values: { subagentCatalog: nextCatalog } },
    'new-child': { values: { dshCombo: { combo: 1, tool: 'read', changedAt: 2000 } } },
  }
  list.set({ ids: [], byId: nextById, projectionsBySession: nextProjections })
  assert.equal(hud(mounted)?.attributes['data-dsh-combo-score'], '81', 'a changed catalog and list take effect immediately')
})
