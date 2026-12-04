import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TranslationProvider } from '@/hooks/useTranslation';
import useTranslation from '@/hooks/useTranslation';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import FileVersionRow from './FileVersionRow';

/**
 * The shared file row in Dutch, with the Dutch the server ships (server/i18n/defaults/nl): "2 versies", "vandaag 10:13",
 * "Gemaakt van …". These are keys with Dutch on the server; a page that shows them in English is reading a server
 * whose catalogue does not have them yet.
 */

const catalogue = (namespace: string): Record<string, string> => (JSON.parse(readFileSync(resolve(process.cwd(), `../server/i18n/defaults/nl/${namespace}.json`), 'utf8')) as { translations: Record<string, string> }).translations;
const DUTCH = { ...catalogue('chat_sources'), ...catalogue('chat_file_viewer'), ...catalogue('chat_file_versions') };

function serveDutch() {
    localStorage.setItem('beeflow_locale', 'nl');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/locales') ? [{ code: 'en' }, { code: 'nl' }] : DUTCH), { headers: { 'Content-Type': 'application/json' } })));
}

const at = (hours: number, minutes: number) => { const d = new Date(); d.setHours(hours, minutes, 0, 0); return d.toISOString(); };

function Row() {
    const { t, locale } = useTranslation();
    return (
        <ul>
            <FileVersionRow id="r1" name="Offerte.pdf" kind="pdf" badgeUnderName onOpen={() => undefined}
                origin={<span>{t('chat_sources.made_from', 'Made from {name}', { name: 'Offerte.docx' })}</span>}
                versions={[{ version: 2, newest: true, when: fileWhen(at(10, 13), t, locale) }, { version: 1, original: true, when: fileWhen(new Date(Date.now() - 86_400_000).toISOString(), t, locale) }]} />
        </ul>
    );
}

describe('the shared file row in Dutch', () => {
    afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

    it('says "2 versies", "vandaag 10:13", "gisteren" and "Gemaakt van …" from the server\'s Dutch', async () => {
        serveDutch();
        render(<TranslationProvider><Row /></TranslationProvider>);
        const row = screen.getByTestId('file-row');
        expect(await within(row).findByText('Gemaakt van Offerte.docx')).toBeInTheDocument();
        const badge = within(row).getByTestId('file-row-expand');
        expect(badge).toHaveTextContent('2 versies');
        await userEvent.setup().click(badge);
        const versions = within(row).getByTestId('file-row-versions');
        expect(versions).toHaveTextContent('Versie 2');
        expect(versions).toHaveTextContent('Nieuwste');
        expect(versions).toHaveTextContent('vandaag 10:13');
        expect(versions).toHaveTextContent(/gisteren \d\d:\d\d/);
        expect(versions).toHaveTextContent('Origineel');
    });
});
