import { ShieldCheck, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

export interface DisclosureModalProps {
  previewOpen?: boolean;
  onClosePreview?: () => void;
}

export function DisclosureModal({ previewOpen = false, onClosePreview }: DisclosureModalProps) {
  const { isDisclosureModalOpen, acceptDisclosure, dismissDisclosureModal } = useAppStore(
    useShallow((s) => ({
      isDisclosureModalOpen: s.isDisclosureModalOpen,
      acceptDisclosure: s.acceptDisclosure,
      dismissDisclosureModal: s.dismissDisclosureModal,
    })),
  );

  const isOpen = isDisclosureModalOpen || previewOpen;
  if (!isOpen) {
    return null;
  }

  const isPreviewOnly = !isDisclosureModalOpen && previewOpen;

  const handleClose = () => {
    if (isDisclosureModalOpen) {
      dismissDisclosureModal();
    }
    if (previewOpen && onClosePreview) {
      onClosePreview();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="disclosure-modal-title"
        className="w-full max-w-lg rounded-2xl border border-[#E7E5E0] bg-white p-6 shadow-sm"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EBF3EE] text-[#4F7A65]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="disclosure-modal-title" className="text-lg font-medium text-slate-800">
                联网透明披露说明
              </h2>
              <p className="text-xs text-slate-500">使用 AI 梳理前向你完整说明数据去向</p>
            </div>
          </div>

          <button
            type="button"
            aria-label="关闭联网披露说明"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-[#F5F3EE] hover:text-slate-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 space-y-3 rounded-xl bg-[#FAF9F6] p-4 text-sm leading-relaxed text-slate-700">
          <p>
            <span className="font-medium text-slate-800">1. 对接服务方：</span>
            您主动发起 AI 梳理、重调草案、再拆细或局部展开时，会使用您自行配置的{' '}
            <span className="font-medium text-[#355A48]">DeepSeek API</span> 发出请求。
          </p>
          <p>
            <span className="font-medium text-slate-800">2. 发送文本范围：</span>
            仅包含当前梳理所需的<span className="font-medium">用户输入</span>、
            <span className="font-medium">目标背景摘要</span>、
            <span className="font-medium">当前节点上下文</span>与
            <span className="font-medium">同级事项的进度</span>。
          </p>
          <p>
            <span className="font-medium text-slate-800">3. 数据用途：</span>
            仅用于协助拆解目标、生成梳理提问与可执行步骤草案，不用于无关用途。
          </p>
          <p className="text-xs text-slate-500">
            应用在本机浏览器保存目标列表、步骤进度与 API Key。离线时仍可查看列表、正计时和勾选完成。
          </p>
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          {isPreviewOnly ? (
            <button
              type="button"
              onClick={handleClose}
              className={`${CALM_SURFACE_CLASSES.primaryButton} px-4 py-2 text-sm font-medium`}
            >
              关闭说明
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleClose}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-sm`}
              >
                暂不使用
              </button>
              <button
                type="button"
                onClick={() => {
                  void acceptDisclosure();
                }}
                className={`${CALM_SURFACE_CLASSES.primaryButton} px-5 py-2 text-sm font-medium`}
              >
                同意并继续
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
