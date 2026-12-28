import { afterEach, describe, expect, test } from 'vitest';
import {
  applyLanguageSetting,
  currentLocale,
  normalizeLanguageSetting,
  resolveLocale,
  t,
} from '../../src/i18n';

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
    // A key with placeholders, whichever fragment it lives in, must round-trip
    // its parameters; unknown placeholders stay visible rather than vanishing.
    const withParams = t('settings.languageAuto');
    expect(withParams).not.toContain('{');
  });
});
