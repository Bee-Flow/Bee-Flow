/**
 * The GUI translation table holds every key of the dictionary (about 46,000)
 * but renders one page of them: search, section and Missing/Translated run over
 * the whole set, the counts describe the whole set, and a row edited on a later
 * page saves the same payload as before and stays on screen.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import GuiStringEditor from './GuiStringEditor';
import { GUI_PAGE_SIZE } from './guiStrings';
import { renderWithClient } from '@/test/render';

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const TOTAL = 250;
const keyOf = (i: number) => `${i < 200 ? 'chat' : 'admin'}.k${String(i).padStart(3, '0')}`;
const DEFAULTS: Record<string, string> = Object.fromEntries(Array.from({ length: TOTAL }, (_, i) => [keyOf(i), `Text ${i}`]));
// Every tenth key is translated: 25 translated, 225 missing.
const TRANSLATIONS: Record<string, string> = Object.fromEntries(Array.from({ length: TOTAL }, (_, i) => i).filter(i => i % 10 === 0).map(i => [keyOf(i), `Tekst ${i}`]));

let fetchSpy: MockInstance<typeof fetch>;
const patches = () => fetchSpy.mock.calls.filter(([url, init]) => String(url).endsWith('/api/languages/nl/gui') && (init as RequestInit | undefined)?.method === 'PATCH');

beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        const u = String(url);
        if (u.endsWith('/api/languages/nl/gui') && (init as RequestInit | undefined)?.method === 'PATCH') {
            const { updates } = JSON.parse(String((init as RequestInit).body)) as { updates: Record<string, string> };
            return json({ translations: { ...TRANSLATIONS, ...updates } });
        }
        if (u.endsWith('/api/languages/nl/gui')) {
            return json({ defaults: DEFAULTS, translations: TRANSLATIONS, namespaces: ['admin', 'chat'], stats: { translated: 25, total: TOTAL, missing: 225, progress: 10 } });
        }
        return json({});
    });
});
afterEach(() => { cleanup(); fetchSpy.mockRestore(); });

// A busy machine renders a page of rows slowly; the default second is too tight.
const SLOW = { timeout: 5000 };
const rows = () => screen.getAllByRole('row').slice(1); // the head row first
const range = () => screen.getByTestId('gui-strings-pager-range').textContent;

describe('GuiStringEditor', () => {
    it('renders one page of rows and pages through the rest', async () => {
        const user = userEvent.setup();
        renderWithClient(<GuiStringEditor locale="nl" />);
        expect(await screen.findByText('chat.k000')).toBeInTheDocument();
        expect(GUI_PAGE_SIZE).toBe(100);
        expect(rows()).toHaveLength(GUI_PAGE_SIZE);
        expect(range()).toBe(`Rows 1–100 of ${TOTAL}`);
        expect(screen.queryByText('chat.k100')).toBeNull();

        await user.click(screen.getByTestId('gui-strings-pager-next'));
        expect(screen.getByText('chat.k100')).toBeInTheDocument();
        expect(screen.queryByText('chat.k000')).toBeNull();
        await user.click(screen.getByTestId('gui-strings-pager-next'));
        expect(rows()).toHaveLength(50);
        expect(range()).toBe(`Rows 201–250 of ${TOTAL}`);
    });

    it('finds a row that sits on a later page, searching keys and English text', async () => {
        const user = userEvent.setup();
        renderWithClient(<GuiStringEditor locale="nl" />);
        const search = await screen.findByRole('searchbox', { name: 'Search keys or values...' });
        await user.type(search, 'k230');
        await waitFor(() => expect(rows()).toHaveLength(1), SLOW);
        expect(screen.getByText('admin.k230')).toBeInTheDocument();

        await user.clear(search);
        await user.type(search, 'Text 187');
        await waitFor(() => expect(screen.getByText('chat.k187')).toBeInTheDocument(), SLOW);
        expect(rows()).toHaveLength(1);
    });

    it('counts over the whole set, not the page on screen', async () => {
        const user = userEvent.setup();
        renderWithClient(<GuiStringEditor locale="nl" />);
        await screen.findByText('chat.k000');
        expect(screen.getByText('25 / 250 (10%)')).toBeInTheDocument();
        expect(screen.getByRole('option', { name: `All (${TOTAL})` })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Missing (225)' })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Translated (25)' })).toBeInTheDocument();

        await user.selectOptions(screen.getByDisplayValue(`All (${TOTAL})`), 'missing');
        expect(range()).toBe('Rows 1–100 of 225');
        await user.selectOptions(screen.getByDisplayValue('All Sections'), 'admin');
        expect(range()).toBe('Rows 1–45 of 45');
    });

    it('saves a row edited on page 2 with the same payload, and keeps it on screen', async () => {
        const user = userEvent.setup();
        renderWithClient(<GuiStringEditor locale="nl" />);
        await screen.findByText('chat.k000');
        await user.selectOptions(screen.getByDisplayValue(`All (${TOTAL})`), 'missing');
        await user.click(screen.getByTestId('gui-strings-pager-next'));
        expect(range()).toBe('Rows 101–200 of 225');

        const input = screen.getByRole('textbox', { name: 'chat.k151' });
        await user.type(input, 'Vertaald');
        await user.tab();
        await waitFor(() => expect(patches()).toHaveLength(1), SLOW);
        expect(JSON.parse(String((patches()[0][1] as RequestInit).body))).toEqual({ updates: { 'chat.k151': 'Vertaald' } });

        // Translated now, yet still listed under Missing and on the same page.
        await waitFor(() => expect(within(screen.getByRole('textbox', { name: 'chat.k151' }).closest('tr') as HTMLElement).getByLabelText('Saved')).toBeInTheDocument(), SLOW);
        expect(screen.getByRole('textbox', { name: 'chat.k151' })).toHaveValue('Vertaald');
        expect(range()).toBe('Rows 101–200 of 225');
    });
});
