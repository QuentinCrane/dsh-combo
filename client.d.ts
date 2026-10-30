import type { Context } from '@deepseek-ai/cordis'

export interface ClientPlugin {
  name: string
  inject: readonly string[]
  apply(ctx: Context): void
  __resetConfigCacheForTests?: () => void
}

declare global {
  interface Window {
    __ModuleLoader__?: {
      load(registration: {
        id: string
        factory: (require: (specifier: string) => any) => ClientPlugin
      }): void
    }
  }
}

export {}
