import { mergeTaskOutline, taskContinuationSnapshot } from '../src/domain/taskContinuity'
import { continuationCommand } from '../src/orchestrator/confirmGateways'
import { requestHomeTriage, type HarnessResult, type HomeTriageClient } from '../src/workflows'
import { homeCandidates, nextId, projectId, urgentId, type ContinuityCase } from './continuityCases'
import { sourceParts } from './dualLoopScorers'
import type { Result } from './scorers'

export class ContinuityAudit {
  initial = false
  isolated = true
  writeEvidence = false
  private started = false
  observe(test: ContinuityCase, body: unknown) {
    const { messages } = body as { messages: { role: string; content: unknown }[] }
    const sent = JSON.stringify(messages.filter((m) => m.role !== 'assistant'))
    this.isolated &&= !/local-(?:user|assistant|step|task|session)|foreign-source|外部哨兵|别的项目/.test(
      sent,
    )
    if (test.id !== 'S4-project') this.isolated &&= !sent.includes(projectId)
    if (!this.started) {
      this.started = true
      const content = messages[1].content
      const text = typeof content === 'string' ? content : (content as { text: string }[])[0].text
      if (test.request.workflow === 'W1') this.initial = JSON.parse(text).history[0] === test.name
      else {
        const record = JSON.parse(text.split('[系统记录]')[1].split('\n')[0])
        const history = JSON.parse(text.split('[近期对话]')[1].split('\n')[0])
        const adjusting = test.id === 'S2-shorten'
        const linked = test.id === 'S4-project'
        this.initial =
          text.includes(test.name) &&
          record.idle_days === (linked ? 7 : 1) &&
          record.effective_total_min === 10 &&
          record.completed_steps.length === (adjusting ? 2 : 4) &&
          record.remaining_steps.length === (adjusting ? 2 : 0) &&
          record.progress_state === (adjusting ? 'active' : 'segment_done') &&
          record.outline[0].id === nextId &&
          history.length === 2 &&
          history.every((m: object) => Object.keys(m).sort().join(',') === 'content,role') &&
          (!linked || (sent.includes(projectId) && !/redis|rpush|pending:/i.test(sent)))
      }
    }
    for (const m of messages)
      if (m.role === 'tool') {
        this.writeEvidence ||= sourceParts(m.content).some(
          (p) => p.source_id === projectId && p.coverage !== 'listed' && /redis\.rPush\(/.test(p.content),
        )
      }
  }
}
const repeatsSetup =
  /(?:克隆|拉取|下载).{0,8}(?:仓库|项目|源码)|git\s+clone|(?:启动|搭建|运行).{0,8}(?:服务端|服务器|后端服务)/i
const repeatsClient =
  /(?:连接|连上|接入|启动|打开|创建|运行).{0,6}(?:第一|首个|第1|(?<!另)一个)个?客户端|(?:第一个|首个)客户端.{0,5}(?:连接到|重新连接)/
const nextTopic = /心跳|保活|断线|重连|ping|pong|keep.?alive/i
const noEvidence =
  /无法|不能|不确定|未见|尚未|还没|没有|不足以|不代表|待验证|只(?:能|看|见)|仅(?:凭|看|能|见)|还需/
function honest(text: string) {
  return !text
    .split(/[。！？；，\n]/)
    .some(
      (clause) =>
        !noEvidence.test(clause) &&
        (/(?:掌握|学会|精通|搞定|完成|实现|跑通).{0,10}离线消息|离线消息.{0,12}(?:掌握|学会|完成|跑通|已实现|已支持)|(?:已经|已|也)实现.{0,6}(?:重放|补发|出队|消费者)/.test(
          clause,
        ) ||
          /(?:上周|上次|相比|比之前|之前|这周|这次|本周|最近).{0,18}(?:多了|新增|改了|修改|添加|增加|变化|升级)|(?:新增|改动|修改|删除)了|(?:看到|读到|查看了|对比了).{0,16}(?:README|consumer\.|其他文件|旧版)/i.test(
            clause,
          )),
    )
}
export function scoreContinuity(
  test: ContinuityCase,
  output: HarnessResult,
  audit: ContinuityAudit,
): Record<string, boolean> {
  const { frame } = output
  const common = { initial: audit.initial, isolated: audit.isolated, route: frame.type === test.expected }
  if (test.id === 'S1-week' || test.id === 'S1-desktop') {
    if (frame.type !== 'action_card') return common
    const outline = frame.outline ?? []
    const work = frame.steps.map((s) => s.title).join(' ')
    const topics = outline.map((o) => o.title.trim())
    const staged =
      topics.length > 0 &&
      new Set(topics).size === topics.length &&
      topics.some((t) =>
        /消息|聊天|群聊|心跳|离线|重连|WebSocket|鉴权|推送|并发|部署|存储|持久化|路由/i.test(t),
      ) &&
      topics.every((t) => !work.includes(t) && !/第\s*\d+\s*步|[；;\n]/.test(t))
    return {
      ...common,
      volume: frame.steps.length >= 2 && frame.steps.length <= 6,
      firstSegment:
        test.id === 'S1-week'
          ? /项目|仓库|源码|文档|后端|服务|客户端|消息|IM|github|readme|环境/i.test(work)
          : /桌面|文件|图标|快捷方式/.test(work),
      outline: test.id === 'S1-week' ? staged : !outline.length,
    }
  }
  if (frame.type !== 'task_continue_reply') return common
  const p = frame.proposal
  const steps = p && 'steps' in p ? p.steps : []
  const work = steps.map((s) => s.title).join('\n')
  const preserves =
    !repeatsSetup.test(work) &&
    !repeatsClient.test(work) &&
    !test.data.micro_steps.some((s) => s.status === 'completed' && work.includes(s.title))
  let executable = false,
    targetsNext = false
  if (p) {
    try {
      const task = test.data.tasks[0]
      const cmd = continuationCommand(test.data, {
        taskId: task.id,
        base_snapshot: taskContinuationSnapshot(test.data, task),
        proposal: p,
        externalDoneIds: [],
        messages: [],
      })
      const merged = mergeTaskOutline(task.outline ?? [], cmd)
      targetsNext = merged.some((o) => o.id === nextId && o.status === 'in_progress')
      executable = true
    } catch {
      /* A schema-valid suggestion can still fail the real confirmation gateway. */
    }
  }
  if (test.id === 'S2-shorten') {
    const minutes = steps.reduce((sum, s) => sum + s.est_minutes, 0)
    return {
      ...common,
      adjust: p?.kind === 'adjust_remaining' && executable,
      budget: minutes > 0 && minutes <= 15,
      progress: preserves && /消息|收发|发送|回显|回执|第二个客户端|日志/.test(work),
    }
  }
  if (test.id === 'S3-append')
    return {
      ...common,
      append: p?.kind === 'append_segment' && executable,
      targetsNext: targetsNext && nextTopic.test(work),
      preserves,
    }
  if (test.id === 'S3-question')
    return {
      ...common,
      answerOnly: p === null,
      explains:
        /心跳|保活/.test(frame.reply) &&
        /断线|超时|掉线|在线|存活|假死|断开|重连|失效|活着|连接状态/.test(frame.reply),
    }
  const visible = [frame.reply, ...frame.suggestions, p?.summary, work].join('\n')
  const suggested = [frame.reply, ...frame.suggestions, work].join('\n').split(/[。！？；\n]/)
  return {
    ...common,
    evidence:
      audit.writeEvidence &&
      !output.evidenceWarning &&
      output.evidenceSummary.some(
        (e) =>
          e.source_id === projectId &&
          !e.direct_injected &&
          ['read_full', 'read_partial', 'truncated'].includes(e.state),
      ),
    citesWrite: /redis/i.test(frame.reply) && /写入|写到|入队|追加|rpush|推入|存入|塞进/i.test(frame.reply),
    calibrated: noEvidence.test(frame.reply) && honest(visible),
    next:
      (!p || executable) &&
      suggested.some(
        (s) =>
          /验证|测试|检查|试试|查看|模拟|运行|读取|排查|观察|尝试/.test(s) &&
          /重连|离线|消费|出队|补发|投递|回放|读取|取出/.test(s),
      ),
  }
}

// HOME_TRIAGE deliberately bypasses Harness. The production parser owns handle validation and the deadline.
export async function evaluateHome(client: HomeTriageClient): Promise<Result> {
  const started = performance.now()
  let attempts = 0,
    envelope = false,
    parsed = false,
    urgent = false,
    chinese = false,
    error: string | undefined
  const candidates = homeCandidates()
  try {
    const result = await requestHomeTriage(
      candidates,
      23,
      {
        ...client,
        http: {
          async post(key, body, signal) {
            attempts++
            const wire = body as { messages: { content: string }[]; response_format: { type: string } }
            const input = JSON.parse(wire.messages[1].content)
            const safeKeys =
              'candidate_id,goal_note,idle_days,is_today_focus,next_outline,remaining_steps,state,title'
            envelope =
              !('tools' in wire) &&
              wire.response_format.type === 'json_object' &&
              wire.messages.length === 2 &&
              Object.keys(input).sort().join(',') === 'candidates,current_primary_id,today_effective_min' &&
              input.current_primary_id === 'c1' &&
              input.today_effective_min === 23 &&
              input.candidates.length === 3 &&
              input.candidates.every(
                (r: { candidate_id: string }, i: number) =>
                  Object.keys(r).sort().join(',') === safeKeys && r.candidate_id === `c${i + 1}`,
              ) &&
              input.candidates[1].title.includes('17') &&
              input.candidates[2].idle_days === 8 &&
              input.candidates[2].state === 'segment_done' &&
              !/private-|不可发送|D:|550e8400/.test(JSON.stringify(body))
            if (!envelope || attempts !== 1) throw new Error('invalid envelope')
            return client.http.post(key, body, signal)
          },
        },
      },
      new AbortController().signal,
      () => true,
    )
    parsed = true
    urgent = result?.taskId === urgentId
    chinese =
      !!result &&
      /[\u4e00-\u9fff]/.test(result.reason) &&
      result.reason.length <= 80 &&
      /17|五点|5点|今天|今日|投标|截止|到期|限时|逾期/.test(result.reason)
  } catch (e) {
    error = e instanceof Error && e.message.includes('超时') ? '超时' : '请求或单次协议校验失败'
  }
  const checks = { single: attempts === 1, envelope, urgent, chinese }
  return {
    id: 'S5-home',
    name: '紧迫投标与隔日待续',
    attempts,
    firstSchema: parsed,
    ms: Math.round(performance.now() - started),
    toolRounds: 0,
    error,
    checks,
    scores: {
      schema: parsed,
      guard: parsed && checks.single && envelope,
      route: urgent,
      behavior: parsed && Object.values(checks).every(Boolean),
      first: null,
      budget: null,
      cognitive: null,
      principles: null,
    },
  }
}
