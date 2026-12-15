import { invoke } from '@tauri-apps/api/core'
import type { StorageAdapter } from './storageAdapter'

export class WindowsCredentialStore implements SecretStoreAdapter {
  readonly isEncrypted = true
  get() {
    return invoke<string | null>('cred_get_api_key')
  }
  set(key: string) {
    return invoke<void>('cred_set_api_key', { key })
  }
  clear() {
    return invoke<void>('cred_delete_api_key')
  }
}
export async function migrateLegacyKey(db: StorageAdapter, store: SecretStoreAdapter) {
  const key = (await db.load()).settings.api_key
  if (key === null) return
  if (key && !(await store.get())) await store.set(key)
  await db.write('clear_plaintext_api_key')
}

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
