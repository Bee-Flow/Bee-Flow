/**
 * The language a person set in Nextcloud, for the web app framed there.
 *
 * The connector's embed script (nextcloud-connector/src/server.js) reads the language of the Nextcloud page and puts it
 * in the frame address after the `#`, as `ncLang=nl`: the part of an address that stays in the browser. This reads it
 * ONCE on boot, before the deep link swaps the address, and takes it out of the address again. The translation
 * provider starts in it while the person has not picked a language in Bee Flow themselves.
 */

import { logger } from './logger';

const KEY = 'ncLang';

let taken: string | null = null;

const isLetters = (code: string): boolean => [...code].every((ch) => ch >= 'a' && ch <= 'z');

/** `#ncLang=nl` (also beside other parts, `#a=1&ncLang=nl`) → 'nl'; anything but a two or three letter code → null. */
export function parseNcLanguage(hash: string): string | null {
    const value = new URLSearchParams(hash.replace(/^#/, '')).get(KEY);
    if (!value || value.length < 2 || value.length > 3) return null;
    return isLetters(value) ? value : null;
}

/** Read the language off the address and remove it there; the rest of the address stays as it is. */
export function takeNcLanguage(win: Pick<Window, 'location' | 'history'> = window): string | null {
    const { pathname, search, hash } = win.location;
    if (!hash.includes(`${KEY}=`)) return taken;
    taken = parseNcLanguage(hash);
    try {
        const rest = new URLSearchParams(hash.replace(/^#/, ''));
        rest.delete(KEY);
        const left = rest.toString();
        win.history.replaceState(win.history.state, '', `${pathname}${search}${left ? `#${left}` : ''}`);
    } catch (err) {
        logger.debug('[ncLanguage] the address stays as it is; the language was read', err);
    }
    return taken;
}

/** The language Nextcloud handed over at boot, or null outside Nextcloud. */
export const ncLanguage = (): string | null => taken;

/** Forget it (tests). */
export function resetNcLanguage(): void { taken = null; }

/**
 * The language the app starts in: a framed demo follows its page (`demoLang`); then the person's own choice
 * (`stored`); then, inside Nextcloud, the language set there; then the browser's (nl, nl-NL → nl).
 */
export function startLocale(demoLang: string | null, stored: string | null, nav: { language?: string; userLanguage?: string } = navigator): string {
    const chosen = demoLang ?? stored ?? taken;
    if (chosen) return chosen;
    return (nav.language || nav.userLanguage || 'en').split('-')[0].toLowerCase() || 'en';
}
