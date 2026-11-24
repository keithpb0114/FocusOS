import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatWorkflowDebugPreview } from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenDisclosurePreview: () => void;
}

export function SettingsModal({
  isOpen,
  onClose,
  onOpenDisclosurePreview,
}: SettingsModalProps) {
  const {
    settings,
    settingsFeedback,
    debugLogs,
    saveApiKey,
    clearApiKey,
    resetDisclosure,
    clearBusinessData,
    clearDebugLogs,
  } = useAppStore(
    useShallow((s) => ({
      settings: s.settings,
      settingsFeedback: s.settingsFeedback,
      debugLogs: s.debugLogs,
      saveApiKey: s.saveApiKey,
      clearApiKey: s.clearApiKey,
      resetDisclosure: s.resetDisclosure,
      clearBusinessData: s.clearBusinessData,
      clearDebugLogs: s.clearDebugLogs,
    })),
  );

  const [keyInput, setKeyInput] = useState(settings.api_key ?? '');
  const [showKey, setShowKey] = useState(false);
  const [confirmClearData, setConfirmClearData] = useState(false);
  const [showDebugLogs, setShowDebugLogs] = useState(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setKeyInput(settings.api_key ?? '');
      setConfirmClearData(false);
      setLocalNotice(null);
    }
  }, [isOpen, settings.api_key]);

  if (!isOpen) {
    return null;
  }

  const handleSaveKey = async () => {
    setLocalNotice(null);
    await saveApiKey(keyInput);
  };

  const handleClearKey = async () => {
    setLocalNotice(null);
    await clearApiKey();
    setKeyInput('');
  };

  const handleResetDisclosure = async () => {
    setLocalNotice(null);
    await resetDisclosure();
  };

  const handleConfirmClearBusinessData = async () => {
    await clearBusinessData();
    setConfirmClearData(false);
    setLocalNotice('已清空全部业务数据，DeepSeek API Key 与联网披露状态已完整保留。');
  };

  const handleCopyDebugLogs = async () => {
    const jsonText = JSON.stringify(debugLogs, null, 2);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(jsonText);
        setLocalNotice(`已复制 ${debugLogs.length} 条 AI 工作流调试日志（JSON）到剪贴板。`);
        return;
      }
    } catch {
      // 回退提示
    }
    setLocalNotice('当前环境不支持直接写入剪贴板，请点击「导出 JSON 文件」下载或展开下方日志复制。');
  };

  const handleExportDebugLogs = () => {
    try {
      const jsonText = JSON.stringify(debugLogs, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `focusos-w1-debug-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setLocalNotice(`已导出 ${debugLogs.length} 条 AI 工作流调试日志文件。`);
    } catch {
      setLocalNotice('导出调试日志文件时遇到问题，可展开下方日志明细直接复制。');
    }
  };

  const handleClearDebugLogs = () => {
    setLocalNotice(null);
    clearDebugLogs();
  };

  const repairedCount = debugLogs.filter((item) => item.outcome === 'repaired').length;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/25 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#E7E5E0] bg-white p-6 shadow-sm"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="settings-modal-title" className="text-lg font-medium text-slate-800">
              本机设置
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              配置 DeepSeek API Key、查看联网透明披露状态与管理本机记录
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#F5F3EE] hover:text-slate-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {(settingsFeedback || localNotice) && (
          <div
            role="status"
            className={`${CALM_SURFACE_CLASSES.gentleNotice} mt-4 px-3.5 py-2.5 text-xs leading-relaxed`}
          >
            {localNotice ?? settingsFeedback}
          </div>
        )}

        <div className="mt-5 space-y-5">
          {/* 1. DeepSeek API Key */}
          <section className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <KeyRound className="h-4 w-4 text-[#4F7A65]" aria-hidden="true" />
              <span>DeepSeek API Key</span>
              <span className={settings.api_key ? CALM_SURFACE_CLASSES.sageBadge : CALM_SURFACE_CLASSES.neutralBadge}>
                {settings.api_key ? '已配置' : '未配置'}
              </span>
            </div>

            <div className="mt-3 space-y-2">
              <label htmlFor="deepseek-api-key-input" className="block text-xs text-slate-600">
                DeepSeek API Key（用于 AI 梳理问答与草案生成）
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="deepseek-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                  className={CALM_SURFACE_CLASSES.input}
                />
                <button
                  type="button"
                  aria-label={showKey ? '隐藏 Key' : '显示 Key'}
                  onClick={() => setShowKey((prev) => !prev)}
                  className={`${CALM_SURFACE_CLASSES.secondaryButton} shrink-0 px-3 py-2.5 text-xs`}
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-slate-500">
                API Key 仅保存在当前设备浏览器的本地存储中，方便开发态试用；你可以随时清除或更换，不会用于其他用途。
              </p>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleSaveKey();
                }}
                className={`${CALM_SURFACE_CLASSES.primaryButton} px-4 py-2 text-xs font-medium`}
              >
                保存 Key
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleClearKey();
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-xs`}
              >
                清除 Key
              </button>
            </div>
          </section>

          {/* 2. 联网透明披露状态 */}
          <section className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <ShieldCheck className="h-4 w-4 text-[#4F7A65]" aria-hidden="true" />
                <span>联网透明披露状态</span>
              </div>
              <span
                className={
                  settings.disclosure_accepted
                    ? CALM_SURFACE_CLASSES.sageBadge
                    : CALM_SURFACE_CLASSES.neutralBadge
                }
              >
                {settings.disclosure_accepted ? '已确认' : '未确认'}
              </span>
            </div>

            <p className="mt-2 text-xs text-slate-500">
              {settings.disclosure_accepted
                ? `已确认时间：${settings.disclosure_accepted_at ?? '本机已记录'}`
                : '首次使用 AI 梳理前会弹出说明，确认后才会连接 DeepSeek API。'}
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onOpenDisclosurePreview}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3.5 py-2 text-xs`}
              >
                查看联网披露说明
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleResetDisclosure();
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1.5 px-3.5 py-2 text-xs`}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>重置披露状态</span>
              </button>
            </div>
          </section>

          {/* 3. 业务数据清理 */}
          <section className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <Trash2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <span>业务数据管理</span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              清空本机的长期目标、阶段、任务、最小步骤、今日时段与计时记录。你的 API Key 与联网披露状态会保留。
            </p>

            {!confirmClearData ? (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => setConfirmClearData(true)}
                  className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3.5 py-2 text-xs`}
                >
                  清空业务数据
                </button>
              </div>
            ) : (
              <div className={`${CALM_SURFACE_CLASSES.gentleNotice} mt-3 p-3 text-xs`}>
                <p className="font-medium">确认清空本机全部目标、任务与计时记录吗？</p>
                <p className="mt-1 opacity-90">
                  此操作不会删除 DeepSeek API Key，也不会重置联网披露状态。
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void handleConfirmClearBusinessData();
                    }}
                    className="rounded-lg bg-[#92400E] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                  >
                    确认清空
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearData(false)}
                    className="rounded-lg border border-[#E7E5E0] bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-[#F5F3EE]"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 4. AI 工作流调试日志（最近 50 条） */}
          <section className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <FileCode2 className="h-4 w-4 text-[#4F7A65]" aria-hidden="true" />
                <span>AI 工作流调试日志</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={CALM_SURFACE_CLASSES.neutralBadge}>
                  最近 {debugLogs.length} 条记录
                </span>
                {repairedCount > 0 && (
                  <span className={CALM_SURFACE_CLASSES.sageBadge}>
                    含 {repairedCount} 次静默修复
                  </span>
                )}
              </div>
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              自动记录每次调用 DeepSeek 的完整 Prompt、原始返回 JSON、耗时与质检修复结果（不记录 API Key），同时在浏览器开发者工具 Console 输出折叠详情，方便打磨 Prompt 与词表。
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowDebugLogs((prev) => !prev)}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1.5 px-3.5 py-2 text-xs`}
              >
                {showDebugLogs ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{showDebugLogs ? '收起日志明细' : '展开日志明细'}</span>
              </button>

              <button
                type="button"
                disabled={debugLogs.length === 0}
                onClick={() => {
                  void handleCopyDebugLogs();
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50`}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>复制 JSON 日志</span>
              </button>

              <button
                type="button"
                disabled={debugLogs.length === 0}
                onClick={handleExportDebugLogs}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>导出 JSON 文件</span>
              </button>

              {debugLogs.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearDebugLogs}
                  className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3.5 py-2 text-xs`}
                >
                  清空调试日志
                </button>
              )}
            </div>

            {showDebugLogs && (
              <div className="mt-3 max-h-80 space-y-2.5 overflow-y-auto rounded-xl border border-[#E7E5E0] bg-white p-3 text-xs">
                {debugLogs.length === 0 ? (
                  <p className="py-4 text-center text-slate-400">
                    暂无 AI 调用记录。发起一轮梳理问答后，这里会展示完整的请求与响应明细。
                  </p>
                ) : (
                  debugLogs.map((log, idx) => (
                    <div
                      key={log.id}
                      className="space-y-2 rounded-xl border border-[#E7E5E0] bg-[#FAF9F6] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-700">
                            #{debugLogs.length - idx}
                          </span>
                          <span
                            className={
                              log.outcome === 'ok'
                                ? CALM_SURFACE_CLASSES.sageBadge
                                : CALM_SURFACE_CLASSES.neutralBadge
                            }
                          >
                            {log.outcome === 'ok'
                              ? '一次通过'
                              : log.outcome === 'repaired'
                                ? '静默修复通过'
                                : `异常 (${log.errorCode ?? 'ERROR'})`}
                          </span>
                          {log.frameType && (
                            <span className={CALM_SURFACE_CLASSES.neutralBadge}>
                              frame: {log.frameType}
                            </span>
                          )}
                        </div>
                        <span className="text-slate-400 tabular-nums">
                          {log.totalDurationMs}ms · {log.totalAttempts} 次请求 ·{' '}
                          {log.timestamp.replace('T', ' ').slice(0, 19)}
                        </span>
                      </div>

                      {log.errorMessage && (
                        <p className="text-amber-800">说明：{formatWorkflowDebugPreview(log.errorMessage)}</p>
                      )}

                      {log.attempts.map((att) => (
                        <details
                          key={`${log.id}-att-${att.attempt}`}
                          className="rounded-lg border border-[#E7E5E0] bg-white p-2"
                        >
                          <summary className="cursor-pointer font-medium text-slate-700">
                            第 {att.attempt} 次请求
                            {att.isRepair ? '（静默修复重试）' : '（首次调用）'} · {att.durationMs}ms ·{' '}
                            {att.validationOk ? '质检通过' : `质检未过（${att.validationErrors.length} 项）`}
                          </summary>
                          <div className="mt-2 space-y-2">
                            {att.validationErrors.length > 0 && (
                              <div className="rounded-lg bg-[#FAF9F6] p-2 text-amber-800">
                                <p className="font-medium">触发质检修复原因：</p>
                                <ul className="mt-1 list-inside list-disc space-y-0.5">
                                  {att.validationErrors.map((errText, errIdx) => (
                                    <li key={errIdx}>{formatWorkflowDebugPreview(errText)}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            <div>
                              <p className="mb-1 font-medium text-slate-600">
                                模型返回 JSON 预览：
                              </p>
                              <pre className="max-h-40 overflow-auto rounded-lg bg-slate-900 p-2 text-[11px] leading-relaxed text-slate-100">
                                {formatWorkflowDebugPreview(att.rawResponseContent || '(empty)')}
                              </pre>
                            </div>
                            <div>
                              <p className="mb-1 font-medium text-slate-600">
                                发送的 Prompt Messages（共 {att.requestMessages.length} 条）：
                              </p>
                              <pre className="max-h-48 overflow-auto rounded-lg bg-slate-100 p-2 text-[11px] leading-relaxed text-slate-700">
                                {formatWorkflowDebugPreview(JSON.stringify(att.requestMessages, null, 2))}
                              </pre>
                            </div>
                          </div>
                        </details>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-sm`}
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
