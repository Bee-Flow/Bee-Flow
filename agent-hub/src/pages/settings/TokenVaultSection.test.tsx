import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { renderWithClient as render } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

/**
 * Characterisation of the personal tokenization vault (Settings → Security).
 *
 * This screen is the dictionary behind Privacy Shield: which real personal
 * value each placeholder stands for. The source says values are shown, not
 * masked, on purpose — so these tests pin exactly what becomes visible, what
 * a failed call looks like, and what the two destructive paths do.
 *
 */

vi.mock('../../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));

// Use the actual catalogue. Changing language may change labels but must
// never trigger a second request for the user's private values.
import EN from '../../i18n/en-defaults';

const stableT = (key: string, fallbackOrParams?: string | Record<string, unknown>, paramsArg?: Record<string, unknown>) => {
    const hasStringFallback = typeof fallbackOrParams === 'string';
    const params = hasStringFallback ? paramsArg : fallbackOrParams;
    let value = (EN as Record<string, string | undefined>)[key];
    if (typeof value !== 'string') value = hasStringFallback ? fallbackOrParams : key;
    if (params && typeof params === 'object') {
        for (const [k, v] of Object.entries(params)) {
            value = value.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
    }
    return value;
};
const i18n = { value: { t: stableT, locale: 'en', setLocale: () => {}, isLoading: false, strings: {} } };
vi.mock('../../hooks/useTranslation', () => ({
    useTranslation: () => i18n.value,
    default: () => i18n.value,
}));

import TokenVaultSection from './TokenVaultSection';
import { authFetch } from '../../utils/helpers';

const jsonRes = (body: object, status: number = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

const ENTRY = {
    id: 'e1',
    token: '[PERSON_1]',
    value: 'Jan Jansen',
    useCount: 12,
    lastUsedAt: '2026-08-01T10:00:00Z',
    unreadable: false,
};

/** Serve one GET payload; every DELETE succeeds unless a test says otherwise. */
function serve(payload: object, { deleteRes = jsonRes({ ok: true }) } = {}) {
    (authFetch as Mock).mockImplementation(async (_url, opts = {}) => {
        if (opts.method === 'DELETE') return deleteRes;
        return jsonRes(payload);
    });
}

const gets = () => (authFetch as Mock).mock.calls.filter(c => (c[1]?.method ?? 'GET') === 'GET');
const deletes = () => (authFetch as Mock).mock.calls.filter(c => c[1]?.method === 'DELETE');
const lastGetUrl = () => String(gets().at(-1)?.[0]);

/** Mount and wait until the first payload has landed. */
async function mount(payload: object, opts?: Parameters<typeof serve>[1]) {
    serve(payload, opts);
    const view = render(<TokenVaultSection />);
    await waitFor(() => expect(authFetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    return view;
}

describe('TokenVaultSection — loading and the first request', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it('asks for the first page with limit=100 and offset=0 and no search term', async () => {
        await mount({ entries: [], total: 0 });
        expect(String(gets()[0][0])).toBe('/api/privacy/token-vault?limit=100&offset=0');
    });

    it('reads the first page once, including after the search debounce', async () => {
        vi.useFakeTimers();
        try {
            serve({ entries: [ENTRY], total: 1 });
            render(<TokenVaultSection />);
            await act(async () => { await vi.advanceTimersByTimeAsync(500); });
            expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
            expect(gets()).toHaveLength(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('shows the catalogue loading label while the first call is in flight', async () => {
        let release: (() => void) | undefined;
        (authFetch as Mock).mockImplementation(() => new Promise(res => { release = () => res(jsonRes({ entries: [], total: 0 })); }));
        render(<TokenVaultSection />);
        expect(screen.getByText('Loading...')).toBeInTheDocument();
        expect(screen.queryByRole('table')).toBeNull();
        (release as () => void)();
        await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    });

    it('keeps the existing page when the translation function changes', async () => {
        const { rerender } = await mount({ entries: [ENTRY], total: 1 });
        i18n.value = { ...i18n.value, t: (k, f, params) => stableT(k, f, params) };
        rerender(<TokenVaultSection />);
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        expect(gets()).toHaveLength(1);
    });
});

describe('TokenVaultSection — what the list shows', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it('renders the real personal value in plain text next to its placeholder', async () => {
        await mount({ entries: [ENTRY], total: 1 });

        expect(screen.getByText('[PERSON_1]')).toBeInTheDocument();
        // By design (see the file header): the vault is unreadable if masked.
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        expect(screen.getByText('12×')).toBeInTheDocument();
        expect(screen.getByText('1 stored')).toBeInTheDocument();
    });

    it('renders the four data column headers plus a screen-reader-only actions column', async () => {
        await mount({ entries: [ENTRY], total: 1 });
        const headers = screen.getAllByRole('columnheader').map(h => h.textContent);
        expect(headers).toEqual(['Placeholder', 'Stands for', 'Used', 'Last used', 'Actions']);
    });

    it('hides the value and offers deletion when the server cannot open the row', async () => {
        await mount({
            entries: [{ ...ENTRY, unreadable: true, value: 'should never be rendered' }],
            total: 1,
        });
        expect(screen.getByText('Cannot be opened — you can delete it')).toBeInTheDocument();
        expect(screen.queryByText('should never be rendered')).toBeNull();
        expect(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' })).toBeInTheDocument();
    });

    it('shows an em dash for a never-used entry and a bare × for a missing count (wart)', async () => {
        await mount({
            entries: [{ id: 'e2', token: '[ORG_1]', value: 'Acme BV' }],
            total: 1,
        });
        const row = screen.getByText('Acme BV').closest('tr') as HTMLTableRowElement;
        expect(within(row).getByText('—')).toBeInTheDocument();
        // useCount undefined renders the multiplier with nothing in front of it.
        expect(within(row).getByText('×')).toBeInTheDocument();
    });

    it('shows the empty state with a hint when nothing is stored', async () => {
        await mount({ entries: [], total: 0 });
        expect(screen.getByText('Nothing stored yet.')).toBeInTheDocument();
        expect(screen.getByText(/Entries appear here when a personal detail/)).toBeInTheDocument();
        expect(screen.queryByRole('table')).toBeNull();
    });

    it('labels the refresh control "Refresh" (common.refresh, from the catalogue)', async () => {
        await mount({ entries: [], total: 0 });
        expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    });

    it('re-requests the current offset when refresh is pressed', async () => {
        await mount({ entries: [ENTRY], total: 1 });
        await userEvent.setup().click(screen.getByRole('button', { name: 'Refresh' }));
        await waitFor(() => expect(gets()).toHaveLength(2));
        expect(lastGetUrl()).toBe('/api/privacy/token-vault?limit=100&offset=0');
    });
});

describe('TokenVaultSection — search', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it('sends the typed term as a search parameter after the debounce', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });
        await user.clear(screen.getByLabelText('Search a value or placeholder…'));
        await user.type(screen.getByLabelText('Search a value or placeholder…'), 'jan');

        await waitFor(
            () => expect(lastGetUrl()).toBe('/api/privacy/token-vault?limit=100&offset=0&search=jan'),
            { timeout: 2000 },
        );
    });

    it('drops the hint and changes the wording when a search returns nothing', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });
        serve({ entries: [], total: 0 });
        await user.clear(screen.getByLabelText('Search a value or placeholder…'));
        await user.type(screen.getByLabelText('Search a value or placeholder…'), 'zzz');

        expect(await screen.findByText('Nothing matches that search.', {}, { timeout: 2000 })).toBeInTheDocument();
        expect(screen.queryByText(/Entries appear here when a personal detail/)).toBeNull();
    });
});

describe('TokenVaultSection — failed loads', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it.each(['refusal', 'offline', 'incomplete'])('keeps the vault size unknown on a failed first read (%s)', async kind => {
        if (kind === 'offline') (authFetch as Mock).mockRejectedValue(new Error('offline'));
        else (authFetch as Mock).mockResolvedValue(jsonRes({}, kind === 'refusal' ? 500 : 200));
        render(<TokenVaultSection />);

        expect(await screen.findByText('Could not load your vault. Please try again.')).toBeInTheDocument();
        expect(screen.queryByText('Nothing stored yet.')).toBeNull();
        expect(screen.queryByText('0 stored')).toBeNull();
        expect(screen.queryByText('Forget everything in this vault')).toBeNull();
    });

    it('does not present old results as matches for a failed new search', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });
        (authFetch as Mock).mockRejectedValue(new Error('offline'));
        await user.type(screen.getByLabelText('Search a value or placeholder…'), 'zzz');
        expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toBeInTheDocument();
        expect(screen.queryByText('Jan Jansen')).toBeNull();
        expect(screen.queryByText('Nothing matches that search.')).toBeNull();
    });

    it('keeps the previously loaded rows on screen when a RELOAD fails', async () => {
        await mount({ entries: [ENTRY], total: 1 });
        (authFetch as Mock).mockResolvedValue(jsonRes({}, 500));
        await userEvent.setup().click(screen.getByRole('button', { name: 'Refresh' }));

        expect(await screen.findByText('Could not load your vault. Please try again.')).toBeInTheDocument();
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        expect(screen.getByText('1 stored')).toBeInTheDocument();
    });
});

describe('TokenVaultSection — forgetting one entry', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it('puts the real value in the app\'s own dialog and sends nothing when it is declined', async () => {
        const user = userEvent.setup();
        const confirmSpy = vi.spyOn(window, 'confirm');
        await mount({ entries: [ENTRY], total: 1 });

        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));

        const dialog = await screen.findByRole('dialog', { name: 'Forget "Jan Jansen"?' });
        expect(within(dialog).getByText('Any saved message that still shows [PERSON_1] will keep showing the placeholder — this cannot be undone.')).toBeInTheDocument();
        expect(confirmSpy).not.toHaveBeenCalled();
        await user.click(screen.getByTestId('confirm-dialog-cancel'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(deletes()).toHaveLength(0);
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        confirmSpy.mockRestore();
    });

    it('falls back to the placeholder in the dialog when the value cannot be opened', async () => {
        const user = userEvent.setup();
        await mount({ entries: [{ ...ENTRY, unreadable: true, value: null }], total: 1 });

        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));
        expect(await screen.findByRole('dialog', { name: 'Forget "[PERSON_1]"?' })).toBeInTheDocument();
    });

    it('deletes by id and drops the row and the counter without re-reading the list', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 3 });

        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));
        await user.click(await screen.findByTestId('confirm-dialog-confirm'));

        await waitFor(() => expect(screen.queryByText('Jan Jansen')).toBeNull());
        expect(deletes()[0][0]).toBe('/api/privacy/token-vault/e1');
        expect(screen.getByText('2 stored')).toBeInTheDocument();
        // Removal is local only — no refresh GET follows.
        expect(gets()).toHaveLength(1);
    });

    it('says so when a delete is rejected — the row stays (it used to stay without a word)', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 }, { deleteRes: jsonRes({ error: 'nope' }, 403) });

        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));
        await user.click(await screen.findByTestId('confirm-dialog-confirm'));

        await waitFor(() => expect(deletes()).toHaveLength(1));
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        expect(screen.getByText('1 stored')).toBeInTheDocument();
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not forget that. Nothing was removed. Please try again.');
    });

    it('takes the message away again once a delete goes through', async () => {
        const user = userEvent.setup();
        let attempt = 0;
        await mount({ entries: [ENTRY], total: 1 });
        (authFetch as Mock).mockImplementation(async (_url, opts = {}) => {
            if (opts.method === 'DELETE') return attempt++ === 0 ? jsonRes({ error: 'nope' }, 403) : jsonRes({ ok: true });
            return jsonRes({ entries: [ENTRY], total: 1 });
        });
        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));
        await user.click(await screen.findByTestId('confirm-dialog-confirm'));
        await screen.findByRole('alert');

        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));
        await user.click(await screen.findByTestId('confirm-dialog-confirm'));
        await waitFor(() => expect(screen.queryByText('Jan Jansen')).toBeNull());
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('TokenVaultSection — forgetting everything', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it('hides the destructive action entirely while the vault is empty', async () => {
        await mount({ entries: [], total: 0 });
        expect(screen.queryByText('Forget everything in this vault')).toBeNull();
    });

    it('asks in the app\'s own dialog, like forgetting one entry, and sends nothing on cancel', async () => {
        const user = userEvent.setup();
        const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
        await mount({ entries: [ENTRY], total: 1 });

        await user.click(screen.getByRole('button', { name: 'Forget everything in this vault' }));
        const dialog = await screen.findByRole('dialog', { name: 'Forget everything in this vault' });
        expect(within(dialog).getByText(/Forget all stored values\?/)).toBeInTheDocument();
        expect(confirmSpy).not.toHaveBeenCalled();

        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(deletes()).toHaveLength(0);
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        confirmSpy.mockRestore();
    });

    it('deletes the whole collection and reloads the list on confirm', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });

        await user.click(screen.getByRole('button', { name: 'Forget everything in this vault' }));
        serve({ entries: [], total: 0 });
        await user.click(await screen.findByRole('button', { name: 'Yes, forget everything' }));

        await waitFor(() => expect(deletes()[0][0]).toBe('/api/privacy/token-vault'));
        await waitFor(() => expect(screen.getByText('Nothing stored yet.')).toBeInTheDocument());
        expect(screen.getByText('0 stored')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Forget everything in this vault' })).toBeNull();
    });

    it('never restores old values after a confirmed purge if the follow-up read fails', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });
        (authFetch as Mock).mockImplementation(async (_url, opts = {}) => opts.method === 'DELETE' ? jsonRes({ ok: true }) : jsonRes({}, 500));
        await user.click(screen.getByRole('button', { name: 'Forget everything in this vault' }));
        await user.click(await screen.findByRole('button', { name: 'Yes, forget everything' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your vault.');
        expect(screen.queryByText('Jan Jansen')).toBeNull();
        expect(screen.queryByText('0 stored')).toBeNull();
    });

    it('reports an unconfirmed deletion if the connection drops', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });
        (authFetch as Mock).mockRejectedValue(new Error('offline'));
        await user.click(screen.getByRole('button', { name: 'Forget this: [PERSON_1]' }));
        await user.click(await screen.findByTestId('confirm-dialog-confirm'));
        expect(await screen.findByRole('alert')).toHaveTextContent('The deletion could not be confirmed.');
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
    });

    it('says so when clear-all is rejected — the dialog closes and the rows stay', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 }, { deleteRes: jsonRes({ error: 'nope' }, 500) });

        await user.click(screen.getByRole('button', { name: 'Forget everything in this vault' }));
        await user.click(await screen.findByRole('button', { name: 'Yes, forget everything' }));

        await waitFor(() => expect(deletes()).toHaveLength(1));
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Forget everything in this vault' })).toBeInTheDocument();
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not forget that. Nothing was removed. Please try again.');
    });
});

describe('TokenVaultSection — paging', () => {
    beforeEach(() => { cleanup(); vi.clearAllMocks(); i18n.value = { ...i18n.value, t: stableT }; });

    it('offers "Show more" whenever the loaded rows fall short of the total', async () => {
        await mount({ entries: [ENTRY], total: 5 });
        expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();
    });

    it('hides "Show more" once the loaded rows account for the total', async () => {
        await mount({ entries: [ENTRY], total: 1 });
        expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    });

    it('"Show more" asks for the rows after the loaded ones and adds them to the list', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 3 });

        serve({ entries: [{ ...ENTRY, id: 'e9', token: '[PERSON_9]', value: 'Piet Peters' }], total: 3 });
        await user.click(screen.getByRole('button', { name: 'Show more' }));

        expect(await screen.findByText('Piet Peters')).toBeInTheDocument();
        // The rows that were already on screen stay; the next read starts after them.
        expect(screen.getByText('Jan Jansen')).toBeInTheDocument();
        expect(lastGetUrl()).toBe('/api/privacy/token-vault?limit=100&offset=1');
        // Two of three rows are loaded, so there is still more to show.
        expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();
    });

    it('continues past a search page without matches and stops on the last page', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 250 });
        serve({ entries: [], total: 250, nextOffset: 100 });
        await user.type(screen.getByLabelText('Search a value or placeholder…'), 'piet');
        expect(await screen.findByText(/No match in the entries checked so far/, {}, { timeout: 3000 })).toBeInTheDocument();
        expect(screen.queryByText('Nothing matches that search.')).toBeNull();
        serve({ entries: [{ ...ENTRY, id: 'e8', value: 'Piet' }], total: 250, nextOffset: 200 });
        await user.click(screen.getByRole('button', { name: 'Show more' }));
        expect(await screen.findByText('Piet')).toBeInTheDocument();
        expect(lastGetUrl()).toContain('offset=100&search=piet');
        serve({ entries: [], total: 250, nextOffset: null });
        await user.click(screen.getByRole('button', { name: 'Show more' }));
        await waitFor(() => expect(lastGetUrl()).toContain('offset=200&search=piet'));
        expect(await screen.findByText('Piet')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    });

    it('drops the answer for an earlier search term that arrives after the current one', async () => {
        const user = userEvent.setup();
        await mount({ entries: [ENTRY], total: 1 });

        let releaseSlow: (res: unknown) => void = () => {};
        const slow = new Promise(resolve => { releaseSlow = resolve; });
        (authFetch as Mock).mockImplementation(async (url) => {
            // "ja" is slow; "jan" answers at once.
            if (String(url).endsWith('search=ja')) return slow;
            return jsonRes({ entries: [{ ...ENTRY, id: 'e2', value: 'Jan Jansen (current)' }], total: 1 });
        });
        const box = screen.getByLabelText('Search a value or placeholder…');
        await user.type(box, 'ja');
        await waitFor(() => expect(lastGetUrl()).toBe('/api/privacy/token-vault?limit=100&offset=0&search=ja'), { timeout: 2000 });
        await user.type(box, 'n');
        expect(await screen.findByText('Jan Jansen (current)', undefined, { timeout: 2000 })).toBeInTheDocument();

        releaseSlow(jsonRes({ entries: [{ ...ENTRY, id: 'e3', value: 'Jasper (stale)' }], total: 1 }));
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(screen.getByText('Jan Jansen (current)')).toBeInTheDocument();
        expect(screen.queryByText('Jasper (stale)')).toBeNull();
    });
});
