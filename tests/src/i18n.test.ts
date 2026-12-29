import { afterEach, describe, expect, test } from 'vitest';
import {
  applyLanguageSetting,
  currentLocale,
  dictionaries,
  normalizeLanguageSetting,
  resolveLocale,
  t,
} from '../../src/i18n';
import electronI18n from '../../electron/i18n.js';

const placeholders = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort();

describe('i18n', () => {
  afterEach(() => {
    applyLanguageSetting('auto');
  });

  test('normalizes unknown language settings to auto', () => {
    expect(normalizeLanguageSetting('ja')).toBe('ja');
    expect(normalizeLanguageSetting('en')).toBe('en');
    expect(normalizeLanguageSetting('auto')).toBe('auto');
    expect(normalizeLanguageSetting('fr')).toBe('auto');
    expect(normalizeLanguageSetting(undefined)).toBe('auto');
    expect(normalizeLanguageSetting(null)).toBe('auto');
  });

  test('auto follows the system language', () => {
    expect(resolveLocale('auto', 'ja-JP')).toBe('ja');
    expect(resolveLocale('auto', 'ja')).toBe('ja');
    expect(resolveLocale('auto', 'en-US')).toBe('en');
    expect(resolveLocale('auto', 'nl-NL')).toBe('en');
    expect(resolveLocale('auto', '')).toBe('en');
    expect(resolveLocale('ja', 'en-US')).toBe('ja');
    expect(resolveLocale('en', 'ja-JP')).toBe('en');
  });

  test('applying a setting switches the current locale', () => {
    applyLanguageSetting('ja');
    expect(currentLocale()).toBe('ja');
    applyLanguageSetting('en');
    expect(currentLocale()).toBe('en');
    applyLanguageSetting('nonsense');
    expect(currentLocale()).toBe(resolveLocale('auto'));
  });

  test('interpolates named placeholders and leaves unknown ones alone', () => {
    applyLanguageSetting('en');
    expect(t('session.foldersCheckedDetail', { fresh: 2, removed: 0 })).toBe('2 new or changed, 0 no longer there.');
    expect(t('session.foldersCheckedDetail', { fresh: 2 })).toBe('2 new or changed, {removed} no longer there.');
  });

  // A missing translation is allowed: it falls back to English.
  test.each([
    ['renderer', dictionaries.en, dictionaries.ja],
    ['main process', electronI18n.en, electronI18n.ja],
  ] as Array<[string, Record<string, string>, Record<string, string>]>)('%s translations match an English text and its placeholders', (_name, en, ja) => {
    expect(Object.keys(ja).filter((key) => !(key in en))).toEqual([]);
    expect(Object.keys(ja).filter((key) => key in en && placeholders(ja[key]).join() !== placeholders(en[key]).join())).toEqual([]);
  });
});
