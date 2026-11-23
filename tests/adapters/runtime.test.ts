import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserStorageAdapter,
  SqliteStorageAdapter,
  TauriHttpAdapter,
  ViteProxyHttpAdapter,
  createHttpAdapter,
  createStorageAdapter,
  getRuntimeEnvironment,
  isTauriRuntime,
} from '../../src/adapters';

describe('adapters/runtime & 双轨工厂', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('无 window（Node 非 DOM 环境）时返回 false 与 non-dom，并选中浏览器适配器', () => {
    expect(typeof window).toBe('undefined');
    expect(isTauriRuntime()).toBe(false);
    expect(getRuntimeEnvironment()).toBe('non-dom');
    expect(createStorageAdapter()).toBeInstanceOf(BrowserStorageAdapter);
    expect(createHttpAdapter()).toBeInstanceOf(ViteProxyHttpAdapter);
  });

  it('普通浏览器 window（无 Tauri 全局变量）返回 false 与 browser', () => {
    vi.stubGlobal('window', {});
    expect(isTauriRuntime()).toBe(false);
    expect(getRuntimeEnvironment()).toBe('browser');
    expect(createStorageAdapter()).toBeInstanceOf(BrowserStorageAdapter);
    expect(createHttpAdapter()).toBeInstanceOf(ViteProxyHttpAdapter);
  });

  it('存在 window.__TAURI_INTERNALS__ 时返回 true 与 tauri，并选中 Tauri Stub', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    expect(isTauriRuntime()).toBe(true);
    expect(getRuntimeEnvironment()).toBe('tauri');
    expect(createStorageAdapter()).toBeInstanceOf(SqliteStorageAdapter);
    expect(createHttpAdapter()).toBeInstanceOf(TauriHttpAdapter);
  });

  it('存在 window.__TAURI__ 时同样识别为 tauri', () => {
    vi.stubGlobal('window', { __TAURI__: {} });
    expect(isTauriRuntime()).toBe(true);
    expect(getRuntimeEnvironment()).toBe('tauri');
  });
});
