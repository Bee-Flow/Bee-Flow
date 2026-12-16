/**
 * Inside Nextcloud the web app starts in the language the person set there, until they pick one in Bee Flow
 * themselves. That language is theirs, so the organisation's default does not replace it, and it is not written as
 * their stored choice: a change in Nextcloud is followed on the next visit.
 */
import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TranslationProvider, useTranslation } from './useTranslation';
import { resetNcLanguage, takeNcLanguage } from '../utils/ncLanguage';

function Probe() {
    const { locale, setLocale, t } = useTranslation();
    return (
        <>
            <span data-testid="locale">{locale}</span>
            <span data-testid="privacy">{t('chat.onespace.privacy', 'Web and memory off')}</span>
            <button type="button" onClick={() => setLocale('en')}>switch</button>
        </>
    );
}

let fetchMock: ReturnType<typeof vi.fn>;
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
    localStorage.clear();
    resetNcLanguage();
    fetchMock = vi.fn(async () => new Response(JSON.stringify([{ code: 'fr', isOrgDefault: true }]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    resetNcLanguage();
    window.history.replaceState({}, '', '/');
});

describe('TranslationProvider inside Nextcloud', () => {
    it('starts in the Nextcloud language, without storing it or asking for the organisation default', async () => {
        window.history.replaceState({}, '', '/#ncLang=nl');
        takeNcLanguage();
        await act(async () => { render(<TranslationProvider><Probe /></TranslationProvider>); });

        expect(screen.getByTestId('locale').textContent).toBe('nl');
        expect(localStorage.getItem('beeflow_locale')).toBeNull();
        expect(urls().some((u) => u.includes('/api/languages/user/locales'))).toBe(false);
        expect(window.location.hash).toBe('');
    });

    it.each([
        [200, 'Webzoeken en geheugen uit'],
        [404, 'Web and memory off'],
    ] as const)('uses the OneSpace translation or its English fallback on HTTP %i', async (status, expected) => {
        fetchMock.mockImplementation(async (url: string) => {
            if (url.endsWith('/locales')) return Response.json([{ code: 'nl' }]);
            return Response.json({ 'chat.onespace.privacy': 'Webzoeken en geheugen uit' }, { status });
        });
        window.history.replaceState({}, '', '/#ncLang=nl');
        takeNcLanguage();
        await act(async () => { render(<TranslationProvider><Probe /></TranslationProvider>); });
        expect(urls().some(u => u.endsWith('/strings/nl'))).toBe(true);
        expect(screen.getByTestId('privacy')).toHaveTextContent(expected);
    });

    it('the language picked in Bee Flow wins', async () => {
        localStorage.setItem('beeflow_locale', 'de');
        window.history.replaceState({}, '', '/#ncLang=nl');
        takeNcLanguage();
        await act(async () => { render(<TranslationProvider><Probe /></TranslationProvider>); });
        expect(screen.getByTestId('locale').textContent).toBe('de');

        await act(async () => { screen.getByText('switch').click(); });
        expect(screen.getByTestId('locale').textContent).toBe('en');
        expect(localStorage.getItem('beeflow_locale')).toBe('en');
    });

    it('outside Nextcloud the organisation default still applies', async () => {
        await act(async () => { render(<TranslationProvider><Probe /></TranslationProvider>); });
        await vi.waitFor(() => expect(screen.getByTestId('locale').textContent).toBe('fr'));
    });
});
