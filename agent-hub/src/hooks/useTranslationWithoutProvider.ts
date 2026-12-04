// For a screen that can render ABOVE the translation provider: the root error boundary wraps it, so a crash replaces
// the provider too, and its words would always be English. It reads the provider when there is one, else the
// catalogue this browser cached for the language it shows (the provider's own build-stamped cache), else English.
import { useContext } from 'react';
import { startLocale } from '../utils/ncLanguage';
import { buildStampedCacheKey, I18N_CACHE_PREFIX } from '../utils/storageMigrations';
import useTranslation, { interpolate, STORAGE_KEY, TranslationContext, type Catalogue, type TranslateFn, type TranslationValue } from './useTranslation';

/** The catalogue this browser cached for the language it shows, or null. Anything that is not a plain object counts as nothing. */
function storedCatalogue(): { locale: string; strings: Catalogue } | null {
    try {
        const locale = startLocale(null, localStorage.getItem(STORAGE_KEY));
        if (!locale || locale === 'en') return null;
        const parsed = JSON.parse(localStorage.getItem(buildStampedCacheKey(I18N_CACHE_PREFIX, locale)) || 'null') as { data?: unknown } | null;
        const data = parsed && typeof parsed === 'object' ? parsed.data : null;
        if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
        return { locale, strings: data as Catalogue };
    } catch {
        return null;
    }
}

export function useTranslationWithoutProvider(): TranslationValue {
    const ctx = useContext(TranslationContext);
    const english = useTranslation();
    if (ctx) return ctx;
    const stored = storedCatalogue();
    if (!stored) return english;
    const { locale, strings } = stored;
    const t: TranslateFn = (key, fallbackOrParams, paramsArg) => {
        const value = strings[key as string];
        if (typeof value !== 'string' || !value) return english.t(key, fallbackOrParams, paramsArg);
        return interpolate(value, typeof fallbackOrParams === 'string' ? paramsArg : fallbackOrParams);
    };
    return { ...english, t, locale, resolvedLocale: locale, strings };
}
