import type { StorageAdapter } from './storageAdapter'

export class DesktopPlaintextStore implements SecretStoreAdapter {
  readonly isEncrypted = false
  constructor(private db: StorageAdapter) {}
  async get() {
    return (await this.db.load()).settings.api_key
  }
  set(value: string) {
    return this.db.write('save_settings', { api_key: value })
  }
  clear() {
    return this.db.write('save_settings', { api_key: null })
  }
}

export interface SecretStoreAdapter {
  readonly isEncrypted: boolean
  get(): Promise<string | null>
  set(value: string): Promise<void>
  clear(): Promise<void>
}

export class BrowserPlaintextStore implements SecretStoreAdapter {
  readonly isEncrypted = false
  private readonly key = 'focusos.deepseek.apiKey'

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage) {}

  async get() {
    return this.storage.getItem(this.key)
  }
  async set(value: string) {
    this.storage.setItem(this.key, value)
  }
  async clear() {
    this.storage.removeItem(this.key)
  }
}
