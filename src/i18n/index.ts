// Lightweight, dependency-free i18n.
//
// English is the source of truth: every message key exists in the English
// dictionary, and any key missing from another locale falls back to English.
// Message text may contain `{name}` placeholders filled from the params
// argument of `t`.
//
// The current language lives in its own small store so components can
// subscribe to it with `useT` without importing the main app store (which
// itself needs `t` for toasts). The app store pushes the persisted
// `settings.language` value in here whenever it changes.

import { create } from 'zustand';
import * as common from './messages/common';
import * as app from './messages/app';
import * as sidebar from './messages/sidebar';
import * as grid from './messages/grid';
import * as review from './messages/review';
import * as duplicates from './messages/duplicates';
import * as settings from './messages/settings';
import * as dialogs from './messages/dialogs';
import * as logic from './messages/logic';
import * as extra from './messages/extra';

import type { LanguageSetting } from '../types';

export type { LanguageSetting };
/** A language the UI can actually render in. */
export type Locale = 'en' | 'ja';

const en = {
  ...common.en,
  ...app.en,
  ...sidebar.en,
  ...grid.en,
  ...review.en,
  ...duplicates.en,
  ...settings.en,
  ...dialogs.en,
  ...logic.en,
  ...extra.en,
};

const ja: Partial<Record<keyof typeof en, string>> = {
  ...common.ja,
  ...app.ja,
  ...sidebar.ja,
  ...grid.ja,
  ...review.ja,
  ...duplicates.ja,
  ...settings.ja,
  ...dialogs.ja,
  ...logic.ja,
  ...extra.ja,
};

export type MessageKey = keyof typeof en;
export type MessageParams = Record<string, string | number>;

export const dictionaries: Record<Locale, Partial<Record<MessageKey, string>>> = { en, ja };

export function normalizeLanguageSetting(value: unknown): LanguageSetting {
  return value === 'en' || value === 'ja' ? value : 'auto';
}

/** The system language as the renderer sees it; empty outside a browser. */
function systemLanguage(): string {
  if (typeof navigator === 'undefined') return '';
  return navigator.language ?? '';
}

export function resolveLocale(setting: LanguageSetting, system: string = systemLanguage()): Locale {
  if (setting === 'en' || setting === 'ja') return setting;
  return system.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

interface I18nState {
  setting: LanguageSetting;
  locale: Locale;
  setSetting: (setting: LanguageSetting) => void;
}

export const useI18n = create<I18nState>()((set) => ({
  setting: 'auto',
  locale: resolveLocale('auto'),
  setSetting: (setting) => {
    const locale = resolveLocale(setting);
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
    set({ setting, locale });
  },
}));

/** Push the persisted setting into the i18n store (called by the app store). */
export function applyLanguageSetting(value: unknown): void {
  useI18n.getState().setSetting(normalizeLanguageSetting(value));
}

export function currentLocale(): Locale {
  return useI18n.getState().locale;
}

function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/**
 * Translate a message key in the current locale, falling back to English.
 * Safe to call outside React (toasts, menu builders); components should use
 * `useT` so they re-render when the language changes.
 */
export function t(key: MessageKey, params?: MessageParams): string {
  const locale = currentLocale();
  const template = dictionaries[locale][key] ?? en[key] ?? key;
  return interpolate(template, params);
}

/** Like `t`, but re-renders the component when the language changes. */
export function useT(): typeof t {
  // Subscribing to the locale is what triggers the re-render; `t` itself
  // reads the current locale from the store.
  useI18n((state) => state.locale);
  return t;
}

/** Tag for Intl formatting; English follows the system's regional format, as many people use English with another region. */
export function intlLocale(): string | undefined {
  return currentLocale() === 'ja' ? 'ja-JP' : undefined;
}

export function formatNumber(value: number): string {
  return value.toLocaleString(intlLocale());
}
