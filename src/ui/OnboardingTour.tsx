import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Compass,
  Play,
  Scissors,
  ShieldCheck,
  Sparkles,
  Timer,
  UserRound,
  X,
} from 'lucide-react'
import { useWorkspace } from '../orchestrator/useFocusStore'
import {
  MAX_COMMON_BLOCKERS,
  ProfileEditorFields,
  profileToDraft,
  type ProfileDraft,
} from './ExecutionPrefs'

interface HoleRect {
  x: number
  y: number
  width: number
  height: number
  radius: number
}

interface TourStep {
  id: string
  badge: string
  title: string
  targets: string[]
  padding: number
  radius: number
  placement: 'bottom' | 'top' | 'center'
}

const STEPS: TourStep[] = [
  {
    id: 'icebreaker',
    badge: '第 1 步 · 起步',
    title: '从「此刻」迈出第一步',
    targets: ['stage-card'],
    padding: 8,
    radius: 28,
    placement: 'center',
  },
  {
    id: 'rhythm',
    badge: '第 2 步 · 节奏',
    title: '轻节奏计时，卡住就再拆小',
    targets: ['stage-card'],
    padding: 8,
    radius: 28,
    placement: 'center',
  },
  {
    id: 'reminder',
    badge: '第 3 步 · 轻提醒',
    title: '「轻提醒」怎么开启与使用',
    targets: ['topbar-reminder'],
    padding: 3,
    radius: 999,
    placement: 'bottom',
  },
  {
    id: 'workspace',
    badge: '第 4 步 · 整理与偏好',
    title: '规划箱与设置抽屉',
    targets: ['topbar-plan', 'topbar-settings'],
    padding: 3,
    radius: 999,
    placement: 'bottom',
  },
  {
    id: 'profile',
    badge: '第 5 步 · 认识你',
    title: '认识一下你',
    targets: [],
    padding: 0,
    radius: 0,
    placement: 'center',
  },
]

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

export function OnboardingTour({
  shellRef,
}: {
  shellRef: React.RefObject<HTMLDivElement | null>
}) {
  const w = useWorkspace()
  const maskId = useId().replace(/:/g, '')
  const [index, setIndex] = useState(0)
  const [closing, setClosing] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>(() =>
    profileToDraft(w.data.user_profile),
  )
  const [shellSize, setShellSize] = useState({ width: 0, height: 0 })
  const [holes, setHoles] = useState<HoleRect[]>([])
  const popoverRef = useRef<HTMLDivElement>(null)

  const step = STEPS[index] ?? STEPS[0]
  const isFirst = index === 0
  const isLast = index === STEPS.length - 1
  const isProfileStep = step.id === 'profile'

  useEffect(() => {
    if (w.tourOpen) {
      setIndex(0)
      setClosing(false)
      setSavingProfile(false)
      setProfileDraft(profileToDraft(useWorkspace.getState().data.user_profile))
    }
  }, [w.tourOpen])

  const measure = useCallback(() => {
    const shell = shellRef.current
    if (!shell) return
    const sr = shell.getBoundingClientRect()
    setShellSize({ width: sr.width, height: sr.height })

    const nextHoles: HoleRect[] = []
    for (const key of step.targets) {
      const el = shell.querySelector<HTMLElement>(`[data-tour-target="${key}"]`)
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) continue
      const pad = step.padding
      const left = clamp(r.left - sr.left - pad, 3, Math.max(3, sr.width - 3))
      const top = clamp(r.top - sr.top - pad, 3, Math.max(3, sr.height - 3))
      const right = clamp(r.right - sr.left + pad, left, sr.width - 3)
      const bottom = clamp(r.bottom - sr.top + pad, top, sr.height - 3)
      const width = right - left
      const height = bottom - top
      nextHoles.push({
        x: left,
        y: top,
        width,
        height,
        radius: Math.min(step.radius, height / 2),
      })
    }
    setHoles(nextHoles)
  }, [shellRef, step])

  useLayoutEffect(() => {
    if (!w.tourOpen) return
    measure()
    const raf = requestAnimationFrame(measure)
    const t1 = setTimeout(measure, 140)
    const t2 = setTimeout(measure, 320)

    const shell = shellRef.current
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    if (ro && shell) {
      ro.observe(shell)
      for (const key of step.targets) {
        const el = shell.querySelector<HTMLElement>(`[data-tour-target="${key}"]`)
        if (el) ro.observe(el)
      }
    }
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(t1)
      clearTimeout(t2)
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [w.tourOpen, measure, shellRef, step])

  const finish = useCallback(async () => {
    if (closing || savingProfile) return
    setClosing(true)
    try {
      await w.closeTour(true)
      if (!useWorkspace.getState().tourOpen) {
        requestAnimationFrame(() => {
          const input = shellRef.current?.querySelector<HTMLTextAreaElement>(
            '[data-tour-input="hero"]',
          )
          input?.focus()
        })
      }
    } finally {
      setClosing(false)
    }
  }, [closing, savingProfile, w, shellRef])

  const saveAndFinish = useCallback(async () => {
    if (closing || savingProfile) return
    setSavingProfile(true)
    try {
      await w.saveUserProfile({
        role_stage: profileDraft.role_stage.trim().slice(0, 40),
        peak_periods: profileDraft.peak_periods.slice(0, 5),
        common_blockers: profileDraft.common_blockers.slice(0, MAX_COMMON_BLOCKERS),
        current_focus_note: profileDraft.current_focus_note.trim().slice(0, 160),
        coach_tone: profileDraft.coach_tone,
        completed_at: Date.now(),
      })
      if (useWorkspace.getState().error) return
      setClosing(true)
      await w.closeTour(true)
      if (!useWorkspace.getState().tourOpen) {
        requestAnimationFrame(() => {
          const input = shellRef.current?.querySelector<HTMLTextAreaElement>(
            '[data-tour-input="hero"]',
          )
          input?.focus()
        })
      }
    } finally {
      setSavingProfile(false)
      setClosing(false)
    }
  }, [closing, savingProfile, profileDraft, w, shellRef])

  useEffect(() => {
    if (!w.tourOpen) return
    const raf = requestAnimationFrame(() => popoverRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [w.tourOpen, index])

  useEffect(() => {
    if (!w.tourOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        void finish()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [w.tourOpen, finish])

  // 计算非动画定位外层与气泡尺寸（与 Motion transform 完全解耦，确保 760×560 下完全居中且按钮可达）
  const maxWidth = isProfileStep ? 520 : 448
  const cardWidth = Math.min(maxWidth, Math.max(300, shellSize.width - 36))
  let anchorStyle: React.CSSProperties = {
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  }
  let cardStyle: React.CSSProperties = {
    width: cardWidth,
    maxHeight: shellSize.height > 0 ? Math.max(240, shellSize.height - 32) : 'calc(100% - 32px)',
  }

  if (shellSize.width > 0 && shellSize.height > 0 && holes.length > 0 && step.placement !== 'center') {
    const minX = Math.min(...holes.map((h) => h.x))
    const maxX = Math.max(...holes.map((h) => h.x + h.width))
    const maxY = Math.max(...holes.map((h) => h.y + h.height))
    const anchorCenterX = (minX + maxX) / 2
    const left = clamp(anchorCenterX - cardWidth / 2, 18, Math.max(18, shellSize.width - cardWidth - 18))
    const top = clamp(maxY + 16, 54, Math.max(54, shellSize.height - 260))
    anchorStyle = { left, top }
    cardStyle = {
      width: cardWidth,
      maxHeight: Math.max(220, shellSize.height - top - 18),
    }
  }

  const busy = closing || savingProfile

  return (
    <AnimatePresence>
      {w.tourOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="FocusOS 新手使用引导"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="tour-layer"
        >
          {/* SVG 镂空聚光灯遮罩（严格受 .app-shell 圆角裁剪） */}
          <svg
            className="tour-mask-svg"
            width={shellSize.width || '100%'}
            height={shellSize.height || '100%'}
            aria-hidden="true"
          >
            <defs>
              <mask id={`tour-mask-${maskId}`}>
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                {holes.map((h, i) => (
                  <rect
                    key={i}
                    x={h.x}
                    y={h.y}
                    width={h.width}
                    height={h.height}
                    rx={h.radius}
                    ry={h.radius}
                    fill="black"
                  />
                ))}
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              className="tour-scrim-fill"
              mask={`url(#tour-mask-${maskId})`}
            />
            {holes.map((h, i) => (
              <rect
                key={i}
                x={h.x}
                y={h.y}
                width={h.width}
                height={h.height}
                rx={h.radius}
                ry={h.radius}
                fill="none"
                className="tour-hole-ring"
              />
            ))}
          </svg>

          {/* 玻璃引导气泡卡片（定位层与 Motion 动画分离） */}
          <div className="tour-popover-anchor" style={anchorStyle}>
            <motion.div
              ref={popoverRef}
              tabIndex={-1}
              key={step.id}
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 320, damping: 30 }}
              className={`tour-popover ${isProfileStep ? 'is-profile' : 'scroll-area'}`}
              style={cardStyle}
            >
              <div className="flex flex-shrink-0 items-center justify-between gap-2">
                <span className="focus-meta-pill">
                  {isProfileStep ? <UserRound size={13} /> : <Compass size={13} />}
                  {step.badge}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="跳过引导"
                  title="跳过引导（Esc）"
                  disabled={busy}
                  onClick={() => void finish()}
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex flex-shrink-0 flex-col gap-1">
                <h2 className="m-0 text-lg font-semibold tracking-tight">{step.title}</h2>
                {isProfileStep && (
                  <p className="muted-text m-0">
                    花 30 秒点选几项，以后 AI 帮你拆解步骤时会更贴合你的作息和习惯，也可以先跳过。
                  </p>
                )}
              </div>

              {step.id === 'icebreaker' && (
                <div className="flex flex-col gap-3">
                  <p className="muted-text m-0">
                    有拖着不想动的事，或脑子乱成一团时，只管写进中央输入框。三种起步方式随你切换：
                  </p>
                  <div className="tour-mini-grid">
                    <div className="tour-mini-item">
                      <span className="font-medium" style={{ color: 'var(--text-1)' }}>
                        眼前的事
                      </span>
                      <span className="subtle-text">拆手头这一件，几分钟就能动</span>
                    </div>
                    <div className="tour-mini-item">
                      <span className="font-medium" style={{ color: 'var(--text-1)' }}>
                        长期目标
                      </span>
                      <span className="subtle-text">先分几个阶段，再从当下开始</span>
                    </div>
                    <div className="tour-mini-item">
                      <span className="font-medium" style={{ color: 'var(--text-1)' }}>
                        理清思绪
                      </span>
                      <span className="subtle-text">把杂念倒出来，先挑一件动</span>
                    </div>
                  </div>
                  <p className="subtle-text m-0">
                    配了 DeepSeek Key 可让 AI 帮拆；不配 Key 也能直接点「不用 AI，直接计时」马上进入计时。
                  </p>
                </div>
              )}

              {step.id === 'rhythm' && (
                <div className="flex flex-col gap-3">
                  <p className="muted-text m-0">
                    FocusOS 只做<strong>正计时</strong>——记录你已经投入的每一秒，不搞令人紧绷的倒计时。
                  </p>
                  <div className="tour-preview-strip" aria-hidden="true">
                    <span
                      className="inline-flex items-center gap-1.5 text-xs font-medium"
                      style={{ color: 'var(--accent-solid)' }}
                    >
                      <Timer size={14} />
                      04:18
                    </span>
                    <span className="tour-preview-chip">
                      <Play size={11} />
                      开始这一步
                    </span>
                    <span className="tour-preview-chip">
                      <Scissors size={11} />
                      太难了，再拆小
                    </span>
                  </div>
                  <p className="subtle-text m-0">
                    开始计时后右上角会出现不打断打字的<strong>悬浮条</strong>，切去工作窗口也能一眼看见当前步骤。中途卡住就点「太难了，再拆小」，<strong>已投入的时间不会丢失</strong>。
                  </p>
                </div>
              )}

              {step.id === 'reminder' && (
                <div className="flex flex-col gap-2.5">
                  <div className="tour-step-list">
                    <div className="tour-step-point">
                      <span className="tour-step-num">1</span>
                      <div>
                        <div className="text-[13px] font-medium">怎么开启</div>
                        <div className="subtle-text">默认关闭，避免打扰。</div>
                      </div>
                    </div>
                    <div className="tour-step-point">
                      <span className="tour-step-num">2</span>
                      <div>
                        <div className="text-[13px] font-medium">什么时候生效</div>
                        <div className="subtle-text">开启后，仅在步骤计时期间运行，并自动记住你正在干活的窗口。</div>
                      </div>
                    </div>
                    <div className="tour-step-point">
                      <span className="tour-step-num">3</span>
                      <div>
                        <div className="text-[13px] font-medium">走神了会怎样</div>
                        <div className="subtle-text">
                          切到分心软件或网页超时后，会弹出提醒卡，点一下就能拉回刚才的工作窗口，或把步骤再拆小。
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="tour-privacy-note">
                    <Bell size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                    <span>不锁屏、不拦截；窗口标题仅在本地临时匹配，不会保存或上传。</span>
                  </div>
                </div>
              )}

              {step.id === 'workspace' && (
                <div className="flex flex-col gap-3">
                  <p className="muted-text m-0">
                    平时只需停留在「此刻」专注眼前这一步，其余功能都轻巧收在顶栏：
                  </p>
                  <div className="tour-step-list">
                    <div className="tour-step-point">
                      <span className="tour-step-num">箱</span>
                      <div>
                        <div className="text-[13px] font-medium">规划箱</div>
                        <div className="subtle-text">
                          管理眼前的事、长期目标路线图、理清思绪聊天室，以及集中存放常用参考文件的「资料库」。
                        </div>
                      </div>
                    </div>
                    <div className="tour-step-point">
                      <span className="tour-step-num">设</span>
                      <div>
                        <div className="text-[13px] font-medium">设置</div>
                        <div className="subtle-text">
                          切换主题、填写 DeepSeek API Key、管理个人档案与 AI 记忆、备份数据，也能随时重看引导。
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {isProfileStep && (
                <div className="tour-profile-scroll scroll-area">
                  <ProfileEditorFields
                    draft={profileDraft}
                    onChange={setProfileDraft}
                    disabled={busy}
                    compact
                  />
                  <div className="tour-privacy-note mt-3">
                    <ShieldCheck
                      size={14}
                      className="mt-0.5 flex-shrink-0"
                      style={{ color: 'var(--accent-solid)' }}
                    />
                    <span>仅存在你的电脑本地，开启 AI 规划时会用于帮你量身拆解；随时可在设置里修改或清空。</span>
                  </div>
                </div>
              )}

              <div
                className="flex flex-shrink-0 flex-wrap items-center justify-between gap-2 pt-3"
                style={{ borderTop: '1px solid var(--divider)' }}
              >
                <div className="flex items-center gap-2">
                  <div
                    className="flex items-center gap-1.5"
                    aria-label={`第 ${index + 1} 步，共 ${STEPS.length} 步`}
                  >
                    {STEPS.map((s, i) => (
                      <span key={s.id} className={`tour-dot ${i === index ? 'active' : ''}`} />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void finish()}
                  >
                    {isProfileStep ? '先跳过' : '跳过'}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {!isFirst && (
                    <button
                      type="button"
                      className="btn btn-glass btn-sm"
                      disabled={busy}
                      onClick={() => setIndex((n) => Math.max(0, n - 1))}
                    >
                      <ArrowLeft size={13} />
                      上一步
                    </button>
                  )}

                  {isLast ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => void saveAndFinish()}
                    >
                      <Sparkles size={13} />
                      {savingProfile ? '正在保存…' : '保存并开始'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => setIndex((n) => Math.min(STEPS.length - 1, n + 1))}
                    >
                      下一步
                      <ArrowRight size={13} />
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
