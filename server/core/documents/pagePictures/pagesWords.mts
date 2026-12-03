/**
 * A page-picture failure in the person's language (core/tools/viewFilePagesTool.mts). The step list beside the chat
 * shows the first sentence of a tool's error; what follows it is advice for the model and stays as it is. Only the
 * failures of drawing pages are known here: any other sentence is returned unchanged.
 *
 *   inPersonWords(error, locale, deps?)   the error with its first sentence translated
 */
import { createRequire } from 'node:module';
import { NO_OFFICE_RENDERER, NOT_DRAWABLE, NOT_READY } from './fileSource.mts';
import { PAGES_NOT_DRAWN, PAGES_TOO_LARGE, PAGES_TOO_LONG, PAGES_UNREADABLE } from './job.mts';

const nodeRequire = createRequire(import.meta.url);

export interface WordsDeps { getStrings?: (locale: string) => Promise<Record<string, string>> }
type Translate = (locale: string, key: string, vars?: Record<string, unknown>, deps?: WordsDeps) => Promise<string>;
type I18n = { translate: Translate; normaliseLocale: (l: string) => string };

/** The sentence a page job failed with, when it is not one of the job's own. */
export const PAGES_NOT_SHOWN = 'The pages of this file could not be shown.';

const firstOf = (text: string): string => text.split(/(?<=[.!?])\s+/)[0] ?? text;

/** The catalogue key of each failure's first sentence. */
const KEYS: ReadonlyMap<string, string> = new Map([
    [PAGES_UNREADABLE, 'file_pages.unreadable'], [PAGES_NOT_DRAWN, 'file_pages.not_drawn'], [PAGES_TOO_LONG, 'file_pages.too_long'],
    [PAGES_TOO_LARGE, 'file_pages.too_large'], [NO_OFFICE_RENDERER, 'file_pages.no_renderer'], [NOT_DRAWABLE, 'file_pages.converter_failed'],
    [NOT_READY, 'file_pages.not_ready'], [PAGES_NOT_SHOWN, 'file_pages.not_shown'],
].map(([sentence, key]) => [firstOf(sentence as string), key as string]));

export async function inPersonWords(error: string, locale: string, deps: WordsDeps = {}): Promise<string> {
    const i18n = nodeRequire('../../../i18n/translate.js') as I18n;
    if (i18n.normaliseLocale(locale) === 'en') return error;
    const first = firstOf(error);
    const key = KEYS.get(first);
    if (!key) return error;
    const said = await i18n.translate(locale, key, {}, deps);
    return said && said !== key ? `${said}${error.slice(first.length)}` : error;
}
