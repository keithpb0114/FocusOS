const credential =
  /(?:^|[^a-z0-9])sk-[a-z0-9_-]+|bearer\s+\S+|(?:api[\s_-]?key|password|passwd|token|secret|密码|口令|密钥)(?:\\*["'])?\s*[:=是为]\s*(?:\\*["'])?[^\s"'\\,}\]]/i

// Bare whitespace is ambiguous: require a printable ASCII token containing a digit.
const spacedCredential = /(?:api[\s_-]?key|password|passwd|token|secret|密码|口令|密钥)\s+(?=[\x21-\x7e]*\d)[\x21-\x7e]{6,}/i

export function hasSensitiveCredential(value: unknown): boolean {
  if (typeof value === 'string') {
    const normalized = value.normalize('NFKC')
    if (credential.test(normalized) || spacedCredential.test(normalized)) return true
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
    ([key, child]) => credential.test(key.normalize('NFKC') + ':value') || hasSensitiveCredential(child),
  )
}

export const hasMemoryCredential = hasSensitiveCredential
