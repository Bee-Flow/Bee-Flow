import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { interpolate } from '@/hooks/useTranslation';
import type { TranslateFn, TranslateParams } from '@/hooks/useTranslation';

/** The dictionaries of the `studio_apps_effects` namespace exactly as the server ships them, and a translator over each. */
const require = createRequire(import.meta.url);

export const ENGLISH: Record<string, string> = require('../../../../../../../server/i18n/defaults/en/studio_apps_effects.js');
const dutchFile = JSON.parse(
    readFileSync(resolve(process.cwd(), '../server/i18n/defaults/nl/studio_apps_effects.json'), 'utf8'),
) as { translations: Record<string, string>; sameAsEnglish?: string[] };
/** The Dutch a reader gets: the translations, plus the keys the file declares the same as English. */
export const DUTCH: Record<string, string> = {
    ...Object.fromEntries((dutchFile.sameAsEnglish ?? []).map((key) => [key, ENGLISH[key]])),
    ...dutchFile.translations,
};

/** Same contract as useTranslation's t: a key the dictionary lacks falls back to the English given at the call. */
function translator(dictionary: Record<string, string>): TranslateFn {
    return (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null): string => {
        const fallback = typeof fallbackOrParams === 'string' ? fallbackOrParams : undefined;
        const values = typeof fallbackOrParams === 'string' ? params : fallbackOrParams;
        return interpolate((key !== undefined && dictionary[key]) || fallback || key || '', values);
    };
}

export const tEn = translator(ENGLISH);
export const tNl = translator(DUTCH);
