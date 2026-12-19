import type { DebugLogEntry } from '../domain/entities'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import { validateFrame } from './frameValidator'
import type { Frame, RequestSpec } from './schemas'

interface ClientOptions {
  http: { post(key: string, body: unknown, signal?: AbortSignal): Promise<unknown> }
  isDisclosureAccepted(): Promise<boolean>
  log(entry: DebugLogEntry): Promise<void>
}
export class DeepSeekClient {
  constructor(private options: ClientOptions) {}
  async run(spec: RequestSpec, key: string, currentOrSignal?: AbortSignal | (() => boolean)): Promise<Frame> {
    const signal = typeof currentOrSignal === 'function' ? undefined : currentOrSignal
    const cancelled = () => signal?.aborted || (typeof currentOrSignal === 'function' && !currentOrSignal())
    const messages = [
      { role: 'system', content: spec.prompt },
      { role: 'user', content: spec.context },
    ]
    for (let attempt = 1; ; attempt++) {
      const start = performance.now()
      const body = {
        model: 'deepseek-chat',
        response_format: { type: 'json_object' },
        messages: [...messages],
      }
      let sent = start,
        received = start,
        result = '通过'
      let trace: string | undefined
      let dispatched = false
      try {
        if (cancelled()) throw new Error('已取消')
        if (!(await this.options.isDisclosureAccepted())) throw new Error('请先在设置中心同意联网披露')
        if (!key) throw new Error('请先在设置中心保存 DeepSeek API Key')
        if (cancelled()) throw new Error('已取消')
        if (hasSensitiveCredential(messages)) throw new Error('请移除敏感凭据后再发送')
        dispatched = true
        sent = performance.now()
        const response = (await this.options.http.post(key, body, signal)) as {
          choices?: { message?: { content?: string } }[]
        }
        received = performance.now()
        if (cancelled()) throw new Error('已取消')
        const content = response?.choices?.[0]?.message?.content ?? ''
        try {
          const frame = validateFrame(JSON.parse(content), spec.mode, spec)
          if (!spec.allowed.includes(frame.type)) throw new Error('本轮只允许 ' + spec.allowed.join(' 或 '))
          const diagnostic = {
            node: frame.type,
            mode: spec.mode,
            task_type: spec.taskType ?? frame.meta?.task_type,
            cognitive: frame.meta?.cognitive_signal,
            budget: spec.explicitBudgetMin ?? frame.meta?.time_budget_min,
            hits: spec.hits ?? 0,
            fp_lens: frame.meta?.fp_lens,
            analysis: 'analysis' in frame ? frame.analysis : undefined,
          }
          const serialized = JSON.stringify(diagnostic)
          if (!hasSensitiveCredential(diagnostic) && !serialized.includes(key)) trace = serialized
          return frame
        } catch (error) {
          result = error instanceof SyntaxError ? 'JSON 解析失败，请输出完整 JSON' : String(error)
          if (hasSensitiveCredential(result)) result = '响应包含敏感凭据'
          if (attempt === 2) throw new Error('草案未通过检查：' + result)
          messages.push(
            { role: 'assistant', content },
            { role: 'user', content: '仅修复后重发 JSON：' + result },
          )
        }
      } catch (error) {
        if (cancelled()) {
          received = performance.now()
          result = '已取消'
          throw new Error(result)
        }
        if (result === '通过') {
          received = performance.now()
          result = '请求失败'
        }
        throw error
      } finally {
        if (dispatched || result === '已取消')
          await this.options.log({
            id: crypto.randomUUID(),
            created_at: Date.now(),
            workflow: spec.workflow,
            attempt,
            result,
            trace,
            api_ms: Math.round(received - sent),
            local_ms: Math.round(sent - start + performance.now() - received),
          })
      }
    }
  }
}
