import { isTauri } from '@tauri-apps/api/core'

export function detectRuntime() {
  return isTauri() ? 'tauri' : 'browser'
}
