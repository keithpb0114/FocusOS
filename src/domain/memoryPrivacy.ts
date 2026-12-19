const credential =
  /(?:^|[^a-z0-9])sk-[a-z0-9_-]+|bearer\s+\S+|(?:api[\s_-]?key|password|passwd|token|secret|密码|口令|密钥)(?:\\*["'])?\s*[:=是为]\s*(?:\\*["'])?[^\s"'\\,}\]]/i

// Bare whitespace is ambiguous: require a printable ASCII token containing a digit.
const spacedCredential =
  /(?:api[\s_-]?key|password|passwd|token|secret|密码|口令|密钥)\s+(?=[\x21-\x7e]*\d)[\x21-\x7e]{6,}/i

export function hasSensitiveCredential(value: unknown): boolean {
  if (typeof value === 'string') {
    const normalized = value.normalize('NFKC')
    if (pemStart.test(normalized) || credential.test(normalized) || spacedCredential.test(normalized))
      return true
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
  return (
    !!value &&
    typeof value === 'object' &&
    Object.entries(value).some(
      ([key, child]) => credential.test(key.normalize('NFKC') + ':value') || hasSensitiveCredential(child),
    )
  )
}

export const hasMemoryCredential = hasSensitiveCredential

const pemStart = /-----BEGIN [A-Z0-9 -]+-----/i
const pemBlock = /-----BEGIN [A-Z0-9 -]+-----[\s\S]*?(?:-----END [A-Z0-9 -]+-----|$)/gi

export function redactLocalPaths(text: string) {
  return text.replace(
    /(?:(?<![a-z])[a-z]:[\\/]+|\\{2,}[^\\/\s]+[\\/]+|\/(?:home|Users)\/)[^\r\n"'<>|，。；]*/gi,
    '[本机路径]',
  )
}

export function redactContext(text: string) {
  const normalized = text.normalize('NFKC')
  const clean = pemStart.test(normalized) ? normalized.replace(pemBlock, '[已隐去]') : text
  const lines = clean
    .split(/\r?\n/)
    .map((line) => (hasSensitiveCredential(line) ? '[已隐去]' : line))
    .join('\n')
  // A credential may span lines or be hidden in JSON escapes.
  return hasSensitiveCredential(lines) ? '[已隐去]' : redactLocalPaths(lines)
}
