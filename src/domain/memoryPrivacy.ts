const credential =
  /(?:^|[^a-z0-9])sk-[a-z0-9_-]+|bearer\s+\S+|api[\s_-]?key|(?:密码|口令|密钥|password|passwd|access[_ -]?token|secret)(?:\\*["'])?\s*(?:[:：=]|是|为|\s+\S)/i

export function hasSensitiveCredential(value: unknown): boolean {
  if (typeof value === 'string') {
    if (credential.test(value.normalize('NFKC'))) return true
    // Contexts and repair messages can contain JSON encoded again inside a string field.
    if (!/^\s*(?:\{|\[|")/.test(value)) return false
    let decoded: unknown
    try {
      decoded = JSON.parse(value)
    } catch {
      return false
    }
    return hasSensitiveCredential(decoded)
  }
  if (Array.isArray(value)) return value.some(hasSensitiveCredential)
  return !!value && typeof value === 'object' && Object.entries(value).some(
    ([key, child]) => credential.test(key.normalize('NFKC') + ':') || hasSensitiveCredential(child),
  )
}

export const hasMemoryCredential = hasSensitiveCredential
