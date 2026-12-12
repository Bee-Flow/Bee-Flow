// Shared i18n test stub.
//
// Most component tests mocked useTranslation with the same identity translator:
//   () => ({ default: () => ({ t: (_k, fallback) => fallback || _k }) })
// The manual mock at src/hooks/__mocks__/useTranslation.tsx uses `tStub` below,
// so a test only needs a bare `vi.mock('@/hooks/useTranslation')`.
//
// NOTE: this matches the real hook's provider-less fallback (a string 2nd arg
// wins, otherwise the key). Tests that assert on specific translated strings or
// raw keys should keep their own inline factory instead.

/** Identity translator: returns the string fallback when given, else the key. */
import type { TranslationValue } from '../hooks/useTranslation';

export function tStub(key: string, fallbackOrParams?: unknown): string {
    return typeof fallbackOrParams === 'string' ? fallbackOrParams : key;
}

/** The value shape the real `useTranslation()` hook returns. */
export const translationValue = {
    t: tStub,
    locale: 'en',
    setLocale: () => {},
    isLoading: false,
    strings: {} as Record<string, string>,
};

/**
 * Like `tStub`, plus `{name}` interpolation (every occurrence) from a params
 * object given as 2nd or 3rd argument, as the real hook does.
 * Used by ./useTranslationParamsMock.
 */
export function tParams(key: string, fallbackOrParams?: unknown, params?: Record<string, unknown>): string {
    let s = typeof fallbackOrParams === 'string' ? fallbackOrParams : key;
    const vars =
        params ?? (fallbackOrParams && typeof fallbackOrParams === 'object' ? (fallbackOrParams as Record<string, unknown>) : undefined);
    for (const [k, v] of Object.entries(vars || {})) s = s.split(`{${k}}`).join(String(v));
    return s;
}

/**
 * A TranslationContext value in another language, for a test that renders a component in a Dutch
 * session without mocking the hook module:
 *
 *   <TranslationContext.Provider value={dictionaryTranslation({ 'x.y': 'Jaarlijks' }, 'nl')}>…
 *
 * A key missing from the dictionary falls back to the English given at the call site.
 */
export function dictionaryTranslation(dictionary: Record<string, string>, locale: string): TranslationValue {
    const t = (key: string | undefined, fallbackOrParams?: unknown, params?: Record<string, unknown> | null) => {
        const own = key != null ? dictionary[key] : undefined;
        return tParams(key ?? '', own ?? fallbackOrParams, (params ?? (typeof fallbackOrParams === 'object' ? fallbackOrParams : undefined)) as Record<string, unknown> | undefined);
    };
    return { t, locale, resolvedLocale: locale, setLocale: () => {}, isLoading: false, strings: dictionary };
}
