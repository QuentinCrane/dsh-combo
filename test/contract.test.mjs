/**
 * DSH Plugin Contract Tests.
 *
 * Validates the Host and Client plugins against DSH architectural contracts:
 * 1. Cordis Context lifecycle and Fiber disposal semantics
 * 2. Session Projection Unit contract (key, version, stateSchema, init, apply, wire)
 * 3. Settings configuration policy and WebServer route lifecycle
 * 4. Checkpoint, restore floor, and deterministic replay compatibility
 * 5. Client module factory, service injection, and slot registration contracts
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Context } from './cordis-mock.mjs'
import * as HostPlugin from '../index.js'
import * as React from './react-shim.mjs'

const CLIENT_BUNDLE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('Host Contract: apply() registers projection unit conforming to ProjectionDefinition', () => {
  const ctx = new Context()
  let registeredUnit = null
  let unregistered = false

  ctx.provide('sessionProjections', {
    register: (def) => {
      registeredUnit = def
      return () => { unregistered = true }
    },
  })

  const fiber = ctx.plugin(HostPlugin)
  assert.ok(registeredUnit, 'Host must register a projection unit with ctx.sessionProjections')
  assert.equal(registeredUnit.key, 'dshCombo')
  assert.equal(registeredUnit.stateVersion, 4)

  // Verify stateSchema contract
  assert.ok(typeof registeredUnit.stateSchema?.parse === 'function')
  const parsedState = registeredUnit.stateSchema.parse({ combo: '42', tool: 123, invalid: true })
  assert.equal(parsedState.combo, 42)
  assert.equal(parsedState.tool, '')
  assert.equal(parsedState.lastThought, null)

  // Verify init() contract
  const initial = registeredUnit.init()
  assert.deepEqual(initial, { combo: 0, tool: '', lastThought: null, lastCallAt: 0, updatedAt: 0 })

  // Verify apply() contract: pure and synchronous
  const next = registeredUnit.apply(initial, {
    type: 'tool/call',
    time: 1000,
    data: { name: 'read' },
  })
  assert.equal(next.combo, 1)
  assert.equal(next.tool, 'read')

  // Verify wire.view & wire.viewSchema
  assert.ok(registeredUnit.wire, 'projection must declare wire view for Client sync')
  assert.ok(typeof registeredUnit.wire.view === 'function')
  assert.ok(typeof registeredUnit.wire.viewSchema?.parse === 'function')
  const wireView = registeredUnit.wire.view(next)
  assert.deepEqual(wireView, { combo: 1, tool: 'read', changedAt: 1000 })
  const validatedWire = registeredUnit.wire.viewSchema.parse(wireView)
  assert.deepEqual(validatedWire, wireView)

  // Verify disposal contract
  fiber.dispose()
  assert.equal(fiber.state, 4, 'fiber state must be DISPOSED')
})

test('Host Contract: settings.configure is called with host plugin fiber', () => {
  const ctx = new Context()
  let configuredFiber = null
  let configuredPresentation = null

  ctx.provide('sessionProjections', { register: () => () => {} })
  ctx.provide('settings', {
    configure: (presentation, fiber) => {
      configuredPresentation = presentation
      configuredFiber = fiber
      return () => {}
    },
  })

  const fiber = ctx.plugin(HostPlugin)
  assert.deepEqual(configuredPresentation, { auto: false })
  assert.equal(configuredFiber, fiber)
})

test('Host Contract: webServer registers exact config route and disposes on unload', () => {
  const ctx = new Context()
  let registeredRoute = null
  let routeDisposed = false

  ctx.provide('sessionProjections', { register: () => () => {} })
  ctx.provide('webServer', {
    register: (route) => {
      registeredRoute = route
      return () => { routeDisposed = true }
    },
  })

  const fiber = ctx.plugin(HostPlugin)
  assert.ok(registeredRoute)
  assert.equal(registeredRoute.kind, 'exact')
  assert.equal(registeredRoute.path, '/dsh-combo/config')
  assert.ok(typeof registeredRoute.handler === 'function')

  fiber.dispose()
  assert.equal(routeDisposed, true, 'route registration must be disposed when host plugin unloads')
})

test('Host Contract: Checkpoint and deterministic replay compatibility', () => {
  // Simulates DSH Session Log checkpoint and recovery
  const { foldCombo, toComboView, ComboStateSchema } = HostPlugin
  let state = { combo: 0, tool: '', lastThought: null, lastCallAt: 0, updatedAt: 0 }

  const historyEvents = [
    { type: 'turn/start', time: 1000, data: { turn: 1 } },
    { type: 'assistant/message', time: 1010, data: { turn: 1, step: 1, interrupted: false } },
    { type: 'tool/call', time: 1020, data: { name: 'bash' } },
    { type: 'tool/result', time: 1030, data: { name: 'bash' } }, // ignored
    { type: 'assistant/message', time: 1040, data: { turn: 1, step: 2, interrupted: false } },
  ]

  for (const ev of historyEvents) {
    state = foldCombo(state, ev)
  }

  // 1. Create checkpoint row (structured clone)
  const checkpointVal = structuredClone(state)
  assert.equal(checkpointVal.combo, 3)
  assert.equal(checkpointVal.tool, '思考')

  // 2. Validate restore schema parse
  const restoredState = ComboStateSchema.parse(checkpointVal)
  assert.deepEqual(restoredState, state)

  // 3. Tail replay over new event
  const tailEvent = { type: 'tool/call', time: 1050, data: { name: 'write' } }
  const advanced = foldCombo(restoredState, tailEvent)
  assert.equal(advanced.combo, 4)
  assert.equal(advanced.tool, 'write')
  assert.deepEqual(toComboView(advanced), { combo: 4, tool: 'write', changedAt: 1050 })
})

test('Client Contract: Module factory initializes without side effects before materialization', () => {
  let loadedRegistration = null
  const originalWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load: (reg) => { loadedRegistration = reg },
    },
  }

  try {
    new Function('window', CLIENT_BUNDLE)(globalThis.window)
    assert.ok(loadedRegistration, 'bundle execution must register with __ModuleLoader__.load')
    assert.equal(loadedRegistration.id, 'dsh-combo', 'registration id must match package name')
    assert.equal(typeof loadedRegistration.factory, 'function', 'must provide factory function')

    // Materialization
    const clientModule = loadedRegistration.factory((specifier) => {
      if (specifier === 'react') return React
      throw new Error(`Unexpected import: ${specifier}`)
    })

    assert.equal(clientModule.name, 'dsh-combo')
    assert.ok(Array.isArray(clientModule.inject))
    // No package paths in runtime inject
    for (const service of clientModule.inject) {
      assert.ok(!service.includes('/') && !service.startsWith('@'), `${service} must be a Cordis service name`)
    }
    assert.ok(typeof clientModule.apply === 'function')
  } finally {
    globalThis.window = originalWindow
  }
})
