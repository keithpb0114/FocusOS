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

  async get() { return this.storage.getItem(this.key) }
  async set(value: string) { this.storage.setItem(this.key, value) }
  async clear() { this.storage.removeItem(this.key) }
}
