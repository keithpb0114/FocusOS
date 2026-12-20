import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Compass,
  History,
  ListTodo,
  MessageCircle,
  Plus,
  SendHorizontal,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useWorkspace, type ContextSourceMeta } from '../orchestrator/useFocusStore'
import type { HandoffProposal } from '../domain/widgets'
import type { ThoughtThread } from '../domain/entities'
import { DynamicCanvas } from './DynamicCanvas'
import { ProfileSuggestionBar } from './ExecutionPrefs'
import { AiThinkingCard, ContextMaterialsBar } from './PlanCards'
import { MaterialPreviewModal } from './MaterialLibrary'

const STARTER_PROMPTS = [
  '脑子里同时挂了好几件事，感觉有点乱',
  '有个想做很久的大目标，但不知道怎么开始',
  '最近总是在拖延，提不起劲动起来',
] as const

const HANDOFF_LABELS: Record<'single_task' | 'long_term_goal', string> = {
  single_task: '眼前的事',
  long_term_goal: '长期目标',
}

function formatMessageTime(ts: number) {
  const date = new Date(ts)
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatThreadTime(ts: number) {
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const date = new Date(ts)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function HandoffProposalCard({
  thread,
  proposal,
  disabled,
  onAccept,
}: {
  thread: ThoughtThread
  proposal: HandoffProposal
  disabled: boolean
  onAccept: (proposal: HandoffProposal) => Promise<void>
}) {
  const [submitting, setSubmitting] = useState(false)
  const handedOff = !!thread.handed_off_to
  const targetLabel = HANDOFF_LABELS[proposal.target_mode]
  const isGoal = proposal.target_mode === 'long_term_goal'

  async function handleClick() {
    if (disabled || submitting) return
    setSubmitting(true)
    try {
      await onAccept(proposal)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="handoff-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="handoff-mode-badge">
          {isGoal ? <Target size={12} /> : <ListTodo size={12} />}
          推荐转入 · {targetLabel}
        </span>
        {handedOff && (
          <span className="handoff-done-badge">
            <Check size={11} />
            已转入对应规划
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <h3 className="m-0 text-[15px] font-semibold leading-snug" style={{ color: 'var(--text-1)' }}>
          {proposal.title}
        </h3>
        <p className="m-0 text-[13.5px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
          {proposal.summary}
        </p>
        {proposal.reason && (
          <div className="handoff-reason">
            <Compass size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
            <span>{proposal.reason}</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
        {handedOff ? (
          <span className="subtle-text">
            已转入「{HANDOFF_LABELS[thread.handed_off_to!]}」，你仍可以在这里继续聊
          </span>
        ) : (
          <span className="subtle-text">会完整带上刚才聊清的背景，不用重新说明</span>
        )}
        <button
          type="button"
          className={`btn btn-sm ${handedOff ? 'btn-glass' : 'btn-primary'}`}
          disabled={disabled || submitting}
          onClick={() => void handleClick()}
        >
          {submitting ? '正在转入…' : handedOff ? '再次带着上下文转入' : '带着上下文转入规划'}
          <ArrowUpRight size={14} />
        </button>
      </div>
    </motion.div>
  )
}

export function ThoughtChat() {
  const w = useWorkspace()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [dismissedError, setDismissedError] = useState('')
  const [browserDragOver, setBrowserDragOver] = useState(false)
  const [previewMaterial, setPreviewMaterial] = useState<ContextSourceMeta | null>(null)
  const [imageTipVisible, setImageTipVisible] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const historyRef = useRef<HTMLDivElement>(null)
  const prevThreadIdRef = useRef<string | null>(w.activeThreadId)

  const threads = w.data.thought_threads
  const activeThread = w.activeThreadId
    ? threads.find((t) => t.id === w.activeThreadId) ?? null
    : null
  const messages = activeThread?.messages ?? []
  const lastMessage = messages[messages.length - 1]
  const latestAssistantId = lastMessage?.role === 'assistant' ? lastMessage.id : null
  const aiReady = w.hasKey && w.data.settings.disclosure_accepted
  const visibleError = w.thoughtError && w.thoughtError !== dismissedError ? w.thoughtError : ''
  const sources = w.activeThreadId
    ? (w.thoughtSourcesByThread[w.activeThreadId] ?? [])
    : w.draftThoughtSources
  const isThoughtScope =
    w.activeContextTarget.scope === 'thought_draft' ||
    w.activeContextTarget.scope === 'thought_thread'
  const isDragging = browserDragOver || (w.dragHover && isThoughtScope)

  useEffect(() => {
    if (!w.thoughtError) setDismissedError('')
  }, [w.thoughtError])

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 40), 144)}px`
  }, [w.thoughtDraft])

  useEffect(() => {
    const switched = prevThreadIdRef.current !== w.activeThreadId
    prevThreadIdRef.current = w.activeThreadId
    bottomRef.current?.scrollIntoView({ behavior: switched ? 'auto' : 'smooth', block: 'end' })
  }, [w.activeThreadId, messages.length, w.thoughtSending])

  useEffect(() => {
    if (!historyOpen) {
      setConfirmDeleteId(null)
      return
    }
    function handlePointerDown(e: MouseEvent) {
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setHistoryOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [historyOpen])

  async function handleSend(raw?: string) {
    const text = (raw ?? w.thoughtDraft).trim()
    if (!text || w.thoughtSending) return
    setDismissedError('')
    await w.sendThoughtMessage(text)
  }

  function handleStarterClick(prompt: string) {
    if (w.thoughtSending) return
    if (aiReady) {
      void handleSend(prompt)
    } else {
      w.setThoughtDraft(prompt)
      textareaRef.current?.focus()
    }
  }

  async function handleAcceptHandoff(proposal: HandoffProposal) {
    if (!activeThread) return
    setDismissedError('')
    await w.acceptHandoff(activeThread.id, proposal)
  }

  function handleComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (imgItem) {
      const file = imgItem.getAsFile()
      if (file) {
        e.preventDefault()
        setImageTipVisible(true)
        void w.addContextImage(file)
        return
      }
    }
    const pasted = e.clipboardData?.getData('text') ?? ''
    if (pasted.length > 1200) {
      e.preventDefault()
      void w.addContextPaste(pasted)
    }
  }

  const headerTitle = activeThread
    ? activeThread.title
    : w.activeThreadId && w.thoughtSending
      ? '正在开启新对话…'
      : '新对话'

  return (
    <>
    <section
      className={`glass-card thought-chat-shell relative ${isDragging ? 'drag-active' : ''}`}
      aria-label="理清思绪聊天室"
      onDragOver={(e) => {
        e.preventDefault()
        setBrowserDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setBrowserDragOver(false)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setBrowserDragOver(false)
        if (e.dataTransfer?.files?.length) {
          void w.dropContextFiles(e.dataTransfer)
        }
      }}
    >
      {/* 拖拽高亮覆层 */}
      <AnimatePresence>
        {isDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="drag-drop-overlay"
          >
            <div className="drag-drop-badge">
              <Upload size={22} style={{ color: 'var(--accent-solid)' }} />
              <span className="text-[15px] font-semibold">松开手，把资料带进这段对话</span>
              <span className="subtle-text">支持文档、代码、文件夹、压缩包与截图</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* 顶部轻量会话条 */}
      <header className="thought-topbar">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div ref={historyRef} className="relative flex min-w-0 items-center gap-2">
            <button
              type="button"
              className="thought-thread-trigger"
              aria-expanded={historyOpen}
              aria-haspopup="menu"
              onClick={() => setHistoryOpen(!historyOpen)}
            >
              <History size={14} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
              <span className="truncate font-medium">{headerTitle}</span>
              {threads.length > 0 && (
                <span className="thought-count-pill">{threads.length}</span>
              )}
              <ChevronDown
                size={13}
                className="flex-shrink-0 transition-transform"
                style={{ transform: historyOpen ? 'rotate(180deg)' : undefined, opacity: 0.7 }}
              />
            </button>

            <AnimatePresence>
              {historyOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  transition={{ duration: 0.16 }}
                  className="thought-history-popover"
                >
                  <div className="flex items-center justify-between px-2.5 pb-1.5 pt-1">
                    <span className="subtle-text font-medium">历史思绪对话（最近 20 条）</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={w.thoughtSending}
                      onClick={() => {
                        w.newThoughtThread()
                        setHistoryOpen(false)
                      }}
                    >
                      <Plus size={13} />
                      新对话
                    </button>
                  </div>

                  {threads.length === 0 ? (
                    <div className="px-3 py-5 text-center">
                      <span className="subtle-text">还没有保存的对话，发一句就会自动记下来</span>
                    </div>
                  ) : (
                    <div className="thought-history-list scroll-area">
                      {threads.map((thread) => {
                        const isActive = thread.id === w.activeThreadId
                        const confirming = confirmDeleteId === thread.id
                        return (
                          <div
                            key={thread.id}
                            className={`thought-history-item ${isActive ? 'active' : ''}`}
                          >
                            {confirming ? (
                              <div className="flex w-full items-center justify-between gap-2 px-1 py-0.5">
                                <span className="subtle-text truncate">删除这条对话？</span>
                                <div className="flex flex-shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    onClick={() => {
                                      setConfirmDeleteId(null)
                                      void w.deleteThoughtThread(thread.id)
                                    }}
                                  >
                                    删除
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    取消
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="flex min-w-0 flex-1 flex-col items-start gap-0.5 bg-transparent p-0 text-left"
                                  disabled={w.thoughtSending && !isActive}
                                  onClick={() => {
                                    w.selectThoughtThread(thread.id)
                                    setHistoryOpen(false)
                                  }}
                                >
                                  <span
                                    className="w-full truncate text-[13px] font-medium"
                                    style={{ color: 'var(--text-1)' }}
                                  >
                                    {thread.title}
                                  </span>
                                  <span className="flex flex-wrap items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--text-3)' }}>
                                    <span>{formatThreadTime(thread.updated_at)}</span>
                                    <span>·</span>
                                    <span>{thread.messages.length} 条消息</span>
                                    {thread.handed_off_to && (
                                      <span className="thought-mini-tag">
                                        已转{HANDOFF_LABELS[thread.handed_off_to]}
                                      </span>
                                    )}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn danger flex-shrink-0"
                                  aria-label={`删除对话 ${thread.title}`}
                                  onClick={() => setConfirmDeleteId(thread.id)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {activeThread?.handed_off_to && (
            <span className="handoff-done-badge hidden sm:inline-flex">
              <Check size={11} />
              已转入{HANDOFF_LABELS[activeThread.handed_off_to]}
            </span>
          )}
        </div>

        <div className="flex flex-shrink-0 items-center gap-1.5">
          <button
            type="button"
            className="btn btn-glass btn-sm"
            disabled={w.thoughtSending || (!activeThread && !w.activeThreadId)}
            title={w.thoughtSending ? '请等待当前回复完成或先停止回复' : '开启一段全新的思绪对话'}
            onClick={() => {
              w.newThoughtThread()
              setHistoryOpen(false)
              textareaRef.current?.focus()
            }}
          >
            <Plus size={13} />
            新对话
          </button>
        </div>
      </header>

      {/* 中央气泡流 */}
      <div className="thought-messages scroll-area">
        {messages.length === 0 && !w.thoughtSending ? (
          <div className="thought-empty">
            <div className="thought-empty-orb">
              <MessageCircle size={22} />
            </div>
            <div className="flex flex-col items-center gap-1.5 text-center">
              <h2 className="m-0 text-lg font-semibold tracking-tight" style={{ color: 'var(--text-1)' }}>
                脑子里乱糟糟的？先倒出来聊聊
              </h2>
              <p className="muted-text m-0 max-w-[440px]">
                这里不用急着列待办，也不用先想清楚结论。把卡在心头的想法慢慢说出来，聊透了再决定要不要转进规划。
              </p>
            </div>
            <div className="thought-starter-list">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="thought-starter-chip"
                  onClick={() => handleStarterClick(prompt)}
                >
                  <Sparkles size={13} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                  <span>{prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="thought-message-list">
            {messages.map((msg) => {
              const isUser = msg.role === 'user'
              return (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  className={`thought-row ${isUser ? 'user' : 'assistant'}`}
                >
                  {isUser ? (
                    <div className="thought-bubble thought-bubble-user">
                      <div className="whitespace-pre-wrap break-words text-[14px] leading-relaxed">
                        {msg.content}
                      </div>
                      <span className="thought-bubble-time">{formatMessageTime(msg.created_at)}</span>
                    </div>
                  ) : (
                    <div className="flex w-full max-w-[88%] flex-col gap-2.5">
                      <AiThinkingCard
                        reactStep={msg.react_step}
                        traceSteps={w.thoughtTraces[msg.id]?.traceSteps ?? []}
                        evidenceWarning={w.thoughtTraces[msg.id]?.evidenceWarning}
                      />

                      <div className="thought-bubble thought-bubble-ai">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: 'var(--accent-solid)' }}>
                            <span className="thought-coach-dot" />
                            FocusOS 教练
                          </span>
                          <span className="thought-bubble-time">{formatMessageTime(msg.created_at)}</span>
                        </div>
                        <div className="whitespace-pre-wrap break-words text-[14px] leading-[1.68]">
                          {msg.content}
                        </div>
                      </div>

                      {msg.widgets && msg.widgets.length > 0 && (
                        <DynamicCanvas
                          key={msg.id}
                          widgets={msg.widgets}
                          readOnly={msg.id !== latestAssistantId || w.thoughtSending}
                          submitLabel="回复以上选择"
                          onSubmit={(summary) => {
                            void w.sendThoughtMessage(summary)
                          }}
                        />
                      )}

                      {msg.handoff_proposal && activeThread && (
                        <HandoffProposalCard
                          thread={activeThread}
                          proposal={msg.handoff_proposal}
                          disabled={w.thoughtSending || w.refining}
                          onAccept={handleAcceptHandoff}
                        />
                      )}
                    </div>
                  )}
                </motion.div>
              )
            })}

            {w.thoughtSending && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="thought-row assistant"
              >
                <div className="thought-bubble thought-bubble-ai thought-thinking" role="status">
                  <div className="thinking-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <span className="muted-text min-w-0 flex-1 truncate">
                    {w.thoughtActivity?.message || '正在认真倾听并帮你理清思路…'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm flex-shrink-0"
                    onClick={() => w.cancelThoughtSend()}
                  >
                    取消
                  </button>
                </div>
              </motion.div>
            )}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* 底部反馈条 + 输入框 */}
      <footer className="thought-footer">
        <AnimatePresence initial={false}>
          {visibleError && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              className="thought-notice error"
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <AlertCircle size={14} className="flex-shrink-0" />
                <span className="truncate">{visibleError}</span>
              </span>
              <button
                type="button"
                className="icon-btn flex-shrink-0"
                aria-label="关闭提示"
                onClick={() => setDismissedError(w.thoughtError)}
              >
                <X size={13} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {!aiReady && (
          <div className="thought-notice info">
            <span className="inline-flex min-w-0 items-center gap-2">
              <SlidersHorizontal size={13} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
              <span className="truncate">
                {w.hasKey ? '开启 AI 联网后即可开始思绪对话' : '配置 DeepSeek API Key 并开启联网后即可对话'}
              </span>
            </span>
            <button
              type="button"
              className="btn btn-glass btn-sm flex-shrink-0"
              onClick={() => w.setSettingsOpen(true)}
            >
              打开设置
            </button>
          </div>
        )}

        {/* 对话顺手画像提议条 */}
        <ProfileSuggestionBar compact scope={{ kind: 'thought', threadId: w.activeThreadId }} />

        {/* 多格式材料芯片条 + 资料库开关 */}
        <ContextMaterialsBar
          sources={sources}
          disabled={w.thoughtSending}
          compact
          imageTipVisible={imageTipVisible}
          onImageAdded={() => setImageTipVisible(true)}
          onDismissImageTip={() => setImageTipVisible(false)}
          onPreview={setPreviewMaterial}
        />

        <div className="thought-composer">
          <textarea
            ref={textareaRef}
            rows={1}
            className="thought-textarea scroll-area"
            aria-label="写下你的想法"
            placeholder="想到什么就说什么，也支持拖拽文件或 Ctrl+V 粘贴截图…"
            value={w.thoughtDraft}
            disabled={w.thoughtSending}
            onPaste={handleComposerPaste}
            onChange={(e) => w.setThoughtDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault()
                void handleSend()
              }
            }}
          />
          <div className="flex items-center justify-between gap-2 pt-1.5">
            <span className="subtle-text">Enter 发送 · Shift + Enter 换行</span>
            {w.thoughtSending ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => w.cancelThoughtSend()}
              >
                <Square size={12} fill="currentColor" />
                停止回复
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!w.thoughtDraft.trim()}
                onClick={() => void handleSend()}
              >
                <SendHorizontal size={13} />
                发送
              </button>
            )}
          </div>
        </div>
      </footer>
    </section>

    <MaterialPreviewModal
      source={previewMaterial}
      onClose={() => setPreviewMaterial(null)}
    />
    </>
  )
}
