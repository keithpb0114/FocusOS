export type RuntimeEnvironment = 'tauri' | 'browser' | 'non-dom';

interface TauriGlobalLike {
  __TAURI_INTERNALS__?: unknown;
  __TAURI__?: unknown;
}

/**
 * 安全探测当前是否运行在 Tauri 2 原生容器内。
 * - Node / 非 DOM 环境无 window，返回 false
 * - Tauri 2 注入 window.__TAURI_INTERNALS__（开启 withGlobalTauri 时亦可能有 window.__TAURI__）
 */
export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const win = window as unknown as TauriGlobalLike;
  return win.__TAURI_INTERNALS__ != null || win.__TAURI__ != null;
}

/** 获取当前运行时环境标识 */
export function getRuntimeEnvironment(): RuntimeEnvironment {
  if (typeof window === 'undefined') {
    return 'non-dom';
  }
  return isTauriRuntime() ? 'tauri' : 'browser';
}
