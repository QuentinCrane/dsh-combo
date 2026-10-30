/**
 * Pure Cordis Context & Fiber Contract Test Harness.
 *
 * Implements the exact Cordis v4 Context, Event, Effect, and Service Container
 * protocol so plugins can be contract-tested in 100% pure Node without needing
 * native electron / asar unpackers.
 */

export class Fiber {
  constructor(ctx, entry) {
    this.ctx = ctx
    this.entry = entry
    this.state = 2 // ACTIVE
    this.disposers = []
  }

  addDisposer(fn) {
    this.disposers.push(fn)
  }

  dispose() {
    this.state = 4 // DISPOSED
    for (let i = this.disposers.length - 1; i >= 0; i--) {
      try {
        this.disposers[i]()
      } catch (err) {
        // preserve teardown
      }
    }
    this.disposers = []
  }
}

export class Context {
  constructor(parent = null) {
    this.parent = parent
    this.services = new Map()
    this.events = new Map()
    this.fiber = new Fiber(this, null)
  }

  extend() {
    const child = new Context(this)
    for (const [key, val] of this.services.entries()) {
      child.services.set(key, val)
      child[key] = val
    }
    child.events = this.events
    return child
  }

  get(name) {
    return this.services.get(name) ?? this.parent?.get(name)
  }

  provide(name, value) {
    this.services.set(name, value)
    this[name] = value
  }

  plugin(plugin, config) {
    const child = this.extend()
    const fiber = new Fiber(child, plugin)
    child.fiber = fiber
    this.fiber.addDisposer(() => fiber.dispose())

    if (typeof plugin === 'function') {
      plugin(child, config)
    } else if (plugin && typeof plugin.apply === 'function') {
      plugin.apply(child, config)
    }
    return fiber
  }

  inject(services, callback) {
    const run = () => {
      const child = this.extend()
      const fiber = new Fiber(child, null)
      child.fiber = fiber
      this.fiber.addDisposer(() => fiber.dispose())
      callback(child)
    }
    const allAvailable = services.every((s) => this.get(s) !== undefined)
    if (allAvailable) {
      run()
    }
  }

  effect(callback, label) {
    const disposer = callback()
    if (typeof disposer === 'function') {
      this.fiber.addDisposer(disposer)
      return disposer
    }
    return () => {}
  }

  on(name, listener) {
    if (!this.events.has(name)) this.events.set(name, new Set())
    this.events.get(name).add(listener)
    const disposer = () => this.events.get(name)?.delete(listener)
    this.fiber.addDisposer(disposer)
    return disposer
  }

  emit(name, ...args) {
    const listeners = this.events.get(name)
    if (listeners) {
      for (const fn of listeners) fn(...args)
    }
  }

  async waterfall(name, initial, ...args) {
    const listeners = [...(this.events.get(name) ?? [])]
    let current = initial
    for (const listener of listeners) {
      current = await listener(current, ...args)
    }
    return current
  }
}
