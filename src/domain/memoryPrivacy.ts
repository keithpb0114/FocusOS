const credential =
  /(?:^|[^a-z0-9])sk-[a-z0-9_-]+|bearer\s+\S+|api[\s_-]?key|(?:密码|口令|密钥|password|passwd|access[_ -]?token|secret)["']?\s*(?:[:：=]|是|为|\s+\S)/i

// Check each field before ranking, exporting or persisting a memory, including legacy entries.
export function hasMemoryCredential(memory: object): boolean {
  return Object.entries(memory).some(([name, value]) =>
    credential.test(name + ':') || (typeof value === 'string' && credential.test(value.normalize('NFKC'))),
  )
}
