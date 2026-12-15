import { createRoot } from 'react-dom/client'
import { Clock3, Focus, PanelsTopLeft, X } from 'lucide-react'
import { useFocusStore } from '../orchestrator/useFocusStore'
import './styles.css'

function Pill() {
  const state = useFocusStore()
  return (
    <aside className="flex h-16 select-none items-center gap-2 bg-slate-900 px-3 text-sm text-white">
      <span data-tauri-drag-region className="flex-1 cursor-move truncate py-4" role="status">
        {state.message === '等待操作' ? '⠿  FocusOS · 拖动微条' : state.message}
      </span>
      <button disabled={state.busy} onClick={() => state.captureLastWorkWindow()}>记录</button>
      <button disabled={state.busy} onClick={state.restoreWorkWindow}>切回</button>
      <button disabled={state.busy} aria-label="隐藏微条" onClick={state.hideFocusPill}><X size={18} /></button>
    </aside>
  )
}

function Dashboard() {
  const state = useFocusStore()
  const browser = state.runtime === 'browser'
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-6 py-10">
      <header>
        <p className="mb-2 text-sm font-medium text-teal-800">
          {browser ? '浏览器 · 开发模式，无加密 · 窗口操作仅模拟' : 'Tauri · 原生桌面'}
        </p>
        <h1 className="text-2xl font-semibold">FocusOS M0 底座验证台</h1>
      </header>
      <fieldset disabled={state.busy} className="space-y-3">
        <section>
          <h2><Clock3 /> 单调时钟</h2>
          <button onClick={state.readClock}>读取时钟</button>
          <output className="ml-4 font-mono">{state.monotonicMs ?? '—'} ms</output>
        </section>
        <section>
          <h2><Focus /> 01 · 无焦点微条</h2>
          <p>在其他应用输入时，点击微条「记录」，检查键盘焦点是否保留。</p>
          <button onClick={state.showFocusPill}>显示微条</button>
          <button onClick={state.hideFocusPill}>隐藏微条</button>
        </section>
        <section>
          <h2><PanelsTopLeft /> 02 · 切回工作窗口</h2>
          <p>点击记录后，3 秒内切到目标窗口。记录完成后回到这里测试切回。</p>
          <button onClick={() => state.captureLastWorkWindow(3000)}>3 秒后记录</button>
          <button onClick={state.restoreWorkWindow}>切回工作窗口</button>
        </section>
      </fieldset>
      <p role="status" className="text-sm text-teal-800">{state.message}</p>
      {state.previewVisible && <Pill />}
    </main>
  )
}

const view = new URLSearchParams(location.search).get('window')
createRoot(document.getElementById('root')!).render(
  view === 'pill' ? <Pill /> :
  view === 'pullback' ? <section>FocusOS · 拉回卡薄视图（M0 占位）</section> : <Dashboard />,
)
