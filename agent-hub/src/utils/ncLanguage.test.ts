import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ncLanguage, parseNcLanguage, resetNcLanguage, startLocale, takeNcLanguage } from './ncLanguage';

const winAt = (pathname: string, search: string, hash: string) => {
    const replaceState = vi.fn();
    return { win: { location: { pathname, search, hash }, history: { state: null, replaceState } } as unknown as Pick<Window, 'location' | 'history'>, replaceState };
};

describe('ncLanguage', () => {
    beforeEach(() => resetNcLanguage());

    it('reads a two or three letter code, also beside other parts', () => {
        expect(parseNcLanguage('#ncLang=nl')).toBe('nl');
        expect(parseNcLanguage('#a=1&ncLang=fil')).toBe('fil');
    });

    it.each(['', '#', '#ncLang=', '#ncLang=n', '#ncLang=nl-NL', '#ncLang=NL', '#ncLang=n1', '#ncLang=dutch', '#other=nl'])('refuses %s', (hash) => {
        expect(parseNcLanguage(hash)).toBeNull();
    });

    it('takes the language off the address and keeps the rest of it', () => {
        const { win, replaceState } = winAt('/index.html', '?ncPath=%2Fapp%2Fcowork', '#ncLang=nl');
        expect(takeNcLanguage(win)).toBe('nl');
        expect(replaceState).toHaveBeenCalledWith(null, '', '/index.html?ncPath=%2Fapp%2Fcowork');
        expect(ncLanguage()).toBe('nl');
    });

    it('leaves another fragment where it is', () => {
        const { win, replaceState } = winAt('/', '', '#screen=2&ncLang=de');
        expect(takeNcLanguage(win)).toBe('de');
        expect(replaceState).toHaveBeenCalledWith(null, '', '/#screen=2');
    });

    it('answers null and touches nothing outside Nextcloud', () => {
        const { win, replaceState } = winAt('/app/chat', '', '#section');
        expect(takeNcLanguage(win)).toBeNull();
        expect(replaceState).not.toHaveBeenCalled();
        expect(ncLanguage()).toBeNull();
    });

    it('the start language: the demo page, then the own choice, then Nextcloud, then the browser', () => {
        const browser = { language: 'fr-FR' };
        expect(startLocale(null, null, browser)).toBe('fr');
        takeNcLanguage(winAt('/', '', '#ncLang=nl').win);
        expect(startLocale(null, null, browser)).toBe('nl');
        expect(startLocale(null, 'de', browser)).toBe('de');
        expect(startLocale('en', 'de', browser)).toBe('en');
        expect(startLocale(null, null, {})).toBe('nl');
        resetNcLanguage();
        expect(startLocale(null, null, {})).toBe('en');
    });
});
