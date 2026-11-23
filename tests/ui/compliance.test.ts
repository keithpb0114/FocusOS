import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const UI_ROOT = path.join(PROJECT_ROOT, 'src', 'ui');
const MAIN_TSX = path.join(PROJECT_ROOT, 'src', 'main.tsx');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('UI Architectural & Copy Compliance (UI-CMP-01)', () => {
  const files = [...collectTsFiles(UI_ROOT), MAIN_TSX];

  it('enforces strict unidirectional dependency isolation in src/ui/ and src/main.tsx', () => {
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `${file} must not access localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(content, `${file} must not access sessionStorage`).not.toMatch(/\bsessionStorage\b/);
      expect(content, `${file} must not call fetch()`).not.toMatch(/\bfetch\s*\(/);
      expect(content, `${file} must not use XMLHttpRequest`).not.toMatch(/\bXMLHttpRequest\b/);
      expect(content, `${file} must not import src/adapters`).not.toMatch(/from\s+['"][^'"]*adapters/);
      expect(content, `${file} must not import src/workflows`).not.toMatch(/from\s+['"][^'"]*workflows/);
      expect(content, `${file} must not import @tauri-apps`).not.toMatch(/@tauri-apps/);
    }
  });

  it('contains zero forbidden copy, zero red overdue/failure styling, and zero legacy monitoring concepts', () => {
    const forbiddenCopyRegex =
      /加密保护|加密存储|已逾期|逾期|未完成失败|惩罚|已失败|拖延是不对的|克服懒惰|自律才能成功|再不行动就完了|抱抱你|你是最棒的|一定能绽放光芒|加油冲鸭|只要努力就|前台进程|未开启观察|未观测|疑似偏离|这次不是|疑似未启动|已补记|已结束·未确认|宽限期|干预预算|干扰清单|放置状态|专注盒子|开始率/;
    const forbiddenRedClassRegex =
      /\b(?:bg|text|border|ring)-(?:red|rose)-\d+|\bcrimson\b|\bdestructive\b|#(?:ef4444|dc2626|f87171|e11d48|b91c1c|f43f5e|991b1b)\b/i;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `${file} contains forbidden copy`).not.toMatch(forbiddenCopyRegex);
      expect(content, `${file} contains forbidden red styling`).not.toMatch(forbiddenRedClassRegex);
    }
  });
});
