import { isTauriRuntime } from './runtime';
import {
  BrowserStorageAdapter,
  SqliteStorageAdapter,
  type StorageAdapter,
} from './storage';
import {
  TauriHttpAdapter,
  ViteProxyHttpAdapter,
  type HttpAdapter,
} from './http';

export * from './runtime';
export * from './storage';
export * from './http';

export function createStorageAdapter(): StorageAdapter {
  return isTauriRuntime() ? new SqliteStorageAdapter() : new BrowserStorageAdapter();
}

export function createHttpAdapter(): HttpAdapter {
  return isTauriRuntime() ? new TauriHttpAdapter() : new ViteProxyHttpAdapter();
}
