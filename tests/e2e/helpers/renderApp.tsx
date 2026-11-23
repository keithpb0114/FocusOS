import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { expect, vi } from 'vitest';

export const ENTITIES_STORAGE_KEY = 'focusos_v1_entities';
export const SETTINGS_STORAGE_KEY = 'focusos_v1_settings';

export interface RenderAppResult {
  container: HTMLElement;
  unmount: () => void;
  reloadApp: () => Promise<RenderAppResult>;
}

export async function renderApp(options?: { clearStorage?: boolean }): Promise<RenderAppResult> {
  cleanup();

  if (options?.clearStorage !== false) {
    window.localStorage.clear();
  }

  vi.resetModules();
  const mod = (await import('../../../src/ui/App')) as {
    default?: React.ComponentType;
    App?: React.ComponentType;
  };
  const AppComponent = mod.default ?? mod.App;
  if (!AppComponent) {
    throw new Error('src/ui/App must export default or named App component');
  }

  const rendered = render(React.createElement(AppComponent));
  return {
    container: rendered.container,
    unmount: rendered.unmount,
    reloadApp: () => reloadApp(rendered.unmount),
  };
}

export async function reloadApp(prevUnmount?: () => void): Promise<RenderAppResult> {
  prevUnmount?.();
  cleanup();
  return renderApp({ clearStorage: false });
}

export function seedSettings(settings: { apiKey?: string; disclosureAccepted?: boolean }): void {
  const disclosureAccepted = Boolean(settings.disclosureAccepted);
  const payload: Record<string, unknown> = {
    api_key: settings.apiKey ?? '',
    disclosure_accepted: disclosureAccepted,
  };
  if (disclosureAccepted) {
    payload.disclosure_accepted_at = new Date().toISOString();
  }
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
}

export function getRawEntitiesJson(): string | null {
  return window.localStorage.getItem(ENTITIES_STORAGE_KEY);
}

export function getRawSettingsJson(): string | null {
  return window.localStorage.getItem(SETTINGS_STORAGE_KEY);
}

const FORBIDDEN_PRIVACY_PATTERNS: readonly RegExp[] = [
  /加密保护/,
  /加密存储/,
];

const FORBIDDEN_LECTURE_CLICHE_PATTERNS: readonly RegExp[] = [
  /拖延是不对的/,
  /必须(?:马上|立刻)?克服懒惰|克服懒惰/,
  /自律才能成功/,
  /抱抱你/,
  /你是最棒的/,
  /一定能绽放光芒/,
];

const FORBIDDEN_OVERDUE_LABELS: readonly RegExp[] = [
  /已逾期/,
  /逾期/,
  /未完成失败/,
  /超时惩罚/,
];

const RED_STYLE_CLASS_PATTERN = /(?:^|[\s:_-])(?:red|rose|crimson|danger|destructive)(?:$|[\s_-]|\d)/i;

const RED_INLINE_STYLE_PATTERN =
  /(?:color|background(?:-color)?|border(?:-color)?)\s*:\s*(?:red|crimson|rose|#(?:ef4444|dc2626|f87171|e11d48|b91c1c|f43f5e|991b1b)|rgb\(\s*(?:239|220|225|244|185)\b|rgba\(\s*(?:239|220|225|244|185)\b)/i;

const RED_BADGE_OVERDUE_OR_FAIL_PATTERN = /逾期|已逾期|失败|已失败|惩罚/;

const LEGACY_MONITORING_CONCEPTS: readonly string[] = [
  '前台进程',
  '未开启观察',
  '未观测',
  '疑似偏离',
  '这次不是',
  '疑似未启动',
  '已补记',
  '已结束·未确认',
  '宽限期',
  '干预预算',
];

function collectSubtreeElements(root?: HTMLElement): Element[] {
  const target = root ?? document.body;
  return [target, ...Array.from(target.querySelectorAll('*'))];
}

function getElementAttributeTexts(el: Element, attrs: readonly string[]): string[] {
  const texts: string[] = [];
  for (const attr of attrs) {
    const val = el.getAttribute(attr);
    if (val) {
      texts.push(val);
    }
  }
  return texts;
}

export function assertNoForbiddenCopy(root?: HTMLElement): void {
  const target = root ?? document.body;
  const elements = collectSubtreeElements(target);
  const candidates = [
    target.textContent ?? '',
    ...elements.flatMap((el) => getElementAttributeTexts(el, ['aria-label', 'title', 'placeholder'])),
  ];

  for (const candidate of candidates) {
    for (const pattern of FORBIDDEN_PRIVACY_PATTERNS) {
      expect(candidate, `禁止出现隐私承诺违规文案: ${pattern}`).not.toMatch(pattern);
    }
    for (const pattern of FORBIDDEN_LECTURE_CLICHE_PATTERNS) {
      expect(candidate, `禁止出现说教或廉价鸡汤文案: ${pattern}`).not.toMatch(pattern);
    }
  }
}

export function assertNoRedOverdueBadges(root?: HTMLElement): void {
  const target = root ?? document.body;
  const elements = collectSubtreeElements(target);

  for (const el of elements) {
    const attrTexts = getElementAttributeTexts(el, ['aria-label', 'title']);
    const textAndAttrs = [el.textContent ?? '', ...attrTexts];

    for (const candidate of textAndAttrs) {
      for (const pattern of FORBIDDEN_OVERDUE_LABELS) {
        expect(candidate, `禁止出现逾期/失败惩戒标签: ${pattern}`).not.toMatch(pattern);
      }
    }

    const classAttr = typeof el.className === 'string' ? el.className : (el.getAttribute('class') ?? '');
    const styleAttr = `${el.getAttribute('style') ?? ''};${(el as HTMLElement).style?.cssText ?? ''}`;
    const hasRedOrDangerStyle =
      RED_STYLE_CLASS_PATTERN.test(classAttr) || RED_INLINE_STYLE_PATTERN.test(styleAttr);

    if (hasRedOrDangerStyle) {
      for (const candidate of textAndAttrs) {
        expect(
          candidate,
          `禁止出现红色/危险样式的逾期或失败标签: ${candidate}`,
        ).not.toMatch(RED_BADGE_OVERDUE_OR_FAIL_PATTERN);
      }
    }
  }
}

export function assertNoLegacyMonitoring(root?: HTMLElement): void {
  const target = root ?? document.body;
  const elements = collectSubtreeElements(target);
  const candidates = [
    target.textContent ?? '',
    ...elements.flatMap((el) => getElementAttributeTexts(el, ['aria-label', 'title', 'placeholder'])),
  ];

  for (const candidate of candidates) {
    for (const concept of LEGACY_MONITORING_CONCEPTS) {
      expect(candidate, `禁止出现 docs/archive 旧版监控/干预/11态概念: ${concept}`).not.toContain(concept);
    }
  }
}
