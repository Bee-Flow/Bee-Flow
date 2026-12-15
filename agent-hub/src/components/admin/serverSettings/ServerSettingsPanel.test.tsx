import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerSetting, ServerSettings } from '@/api/queries/serverSettings';
import { withQueryClient } from '@/test/queryWrapper';
import ServerSettingsPanel from './index';
import { asInput, formatValue, parseInput, suitableUnit, unitsFor } from './values';

function row(name: string, patch: Partial<ServerSetting> = {}): ServerSetting {
    return {
        name, environmentName: name, group: 'search', kind: 'integer', defaultValue: 6, min: 0, max: 20,
        environment: null, invalidEnvironment: false, override: null, active: null, restart: false, pending: false, ...patch,
    };
}
const images = row('WEB_SEARCH_IMAGES_PER_SEARCH', { environment: 3 });
const icons = row('WEB_SEARCH_SITE_ICONS', { kind: 'switch', defaultValue: 1, max: 1 });
const requests = row('DIRECT_CHAT_RPM', { group: 'chat', min: 1, max: 100000, defaultValue: 60, restart: true });
const score = row('KB_MIN_SCORE', { group: 'knowledge', kind: 'decimal', defaultValue: 0.35, max: 1 });

function data(settings = [images, icons, requests, score], revision = 1): ServerSettings {
    return {
        revision, refreshSeconds: 30, settings,
        reference: { server: ['SESSION_SECRET', 'CORE_DATABASE_URL'], providers: ['IONOS_API_KEY'] },
    };
}

function mount(...responses: [unknown, number?][]) {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
        const [body, status = 200] = responses.shift() ?? [data()];
        return Response.json(await body, { status });
    });
    vi.stubGlobal('fetch', fetch);
    render(withQueryClient(<ServerSettingsPanel />));
    return {
        user: userEvent.setup(),
        writes: () => fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH')
            .map(([url, init]) => ({ url, ...JSON.parse(String(init?.body)) })),
    };
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const open = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    await user.click(await button(name));
    return within(await screen.findByRole('dialog'));
};
const change = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const field = screen.getByRole('textbox', { name: 'New value' });
    await user.clear(field);
    await user.type(field, text);
};
afterEach(() => vi.unstubAllGlobals());

describe('Server settings', () => {
    it('opens on common choices, then finds advanced controls by topic and secret names without an editor', async () => {
        const { user, writes } = mount();
        expect(await button(/Images per web search/)).toHaveTextContent('Environment');
        expect(screen.queryByText('KB_MIN_SCORE')).not.toBeInTheDocument();
        await user.selectOptions(screen.getByRole('combobox', { name: 'Topic' }), 'knowledge');
        expect(await button(/Minimum relevance score/)).toHaveTextContent('KB_MIN_SCORE');
        expect(screen.queryByText('WEB_SEARCH_IMAGES_PER_SEARCH')).not.toBeInTheDocument();
        await user.click(await button('Clear filters'));
        await user.type(screen.getByRole('searchbox'), 'session secret');
        expect(screen.getByText('SESSION_SECRET')).toBeVisible();
        expect(screen.queryByRole('button', { name: /\bEdit\b/ })).toBeNull();
        await user.click(await button(/Names only/));
        expect(screen.getByRole('searchbox')).toHaveValue('session secret');
        expect(screen.queryByText('IONOS_API_KEY')).toBeNull();
        await user.click(await button('Clear filters'));
        await user.click(await button(/Names only/));
        expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute('href', '/app/admin/ai-config/providers');
        expect(writes()).toHaveLength(0);
    });

    it('never applies an in-flight list refresh to an open draft', async () => {
        let finish!: (value: ServerSettings) => void;
        const refreshing = new Promise<ServerSettings>(resolve => { finish = resolve; });
        const { user, writes } = mount([data([images])], [refreshing], [{ code: 'settings_changed' }, 409]);
        await user.click(await button('Refresh'));
        const d = await open(user, /Images per web search/);
        await change(user, '9');
        finish(data([{ ...images, override: 7, active: 7 }], 2));
        await waitFor(() => expect(screen.getByText('Dashboard')).toBeInTheDocument());
        await user.click(d.getByRole('button', { name: 'Save change' }));
        expect(await d.findByText(/Another administrator/)).toBeVisible();
        expect(writes()[0].revision).toBe(1);
        expect(d.getByRole('textbox')).toHaveValue('9');
    });

    it('shows only predefined paper sizes and saves the selected index', async () => {
        const paper = row('DOCUMENT_PAGE_SIZE', { group: 'features', kind: 'choice', min: 0, max: 1,
            options: ['A4', 'Letter'], defaultValue: 0 });
        const { user, writes } = mount([data([paper])], [data([{ ...paper, override: 1, active: 1 }], 2)]);
        const d = await open(user, /Default paper size/);
        await user.selectOptions(d.getByRole('combobox', { name: /New value/ }), 'Letter');
        expect(d.getByText(/New work will use Letter/)).toBeVisible();
        await user.click(d.getByRole('button', { name: 'Save change' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(writes()[0].changes).toEqual([{ name: paper.name, value: 1 }]);
        expect(await button(/Default paper size/)).toHaveTextContent('Letter');
    });

    it('converts seconds and milliseconds and explains a zero limit', async () => {
        const time = row('WEB_SEARCH_FETCH_TIMEOUT_MS', { min: 1000, max: 86400000, defaultValue: 8000 });
        const cap = row('AUTOMATION_TABLE_MAX_ROWS', { group: 'automationTables', zero: 'unlimited' });
        const { user, writes } = mount([data([time, cap])], [data([{ ...time, override: 12500, active: 12500 }, cap], 2)]);
        const d = await open(user, /Time limit per web page/);
        expect(d.getByRole('textbox')).toHaveValue('8');
        await change(user, '12,5');
        await user.selectOptions(d.getByRole('combobox', { name: 'Unit' }), 'ms');
        expect(d.getByRole('textbox')).toHaveValue('12500');
        await user.click(d.getByRole('button', { name: 'Save change' }));
        await user.click(await button(/Editable/));
        expect(writes()[0].changes).toEqual([{ name: time.name, value: 12500 }]);
        const table = await open(user, /Rows per table/);
        await change(user, '0');
        expect(table.getByText(/New work will use 0 \(no limit\)/)).toBeVisible();
    });

    it('validates whole numbers, saves zero and resets to the deployment value', async () => {
        const { user, writes } = mount([data([images])], [data([{ ...images, override: 0, active: 0 }], 2)], [data([images], 3)]);
        const dialog = await open(user, /Images per web search/);
        expect(dialog.getByRole('textbox')).toHaveValue('3');
        const submit = dialog.getByRole('button', { name: 'Save change' });
        expect(submit).toBeDisabled();
        await change(user, '21');
        expect(submit).toBeDisabled();
        await change(user, '2.5');
        expect(submit).toBeDisabled();
        await change(user, '0');
        await user.click(submit);
        expect(await screen.findByText(/Saved “Images/)).toBeVisible();
        expect(writes()).toEqual([{ url: expect.stringMatching(/\/api\/admin\/server-settings$/), revision: 1, changes: [{ name: images.name, value: 0 }] }]);
        await user.click(await button(/Customised/));
        expect(await button(/Images per web search/)).toHaveTextContent('Dashboard');
        const edit = await open(user, /Images per web search/);
        await user.click(edit.getByRole('button', { name: 'Remove dashboard override' }));
        expect(edit.getByText(/Use 3 from the environment/)).toBeVisible();
        await user.click(edit.getByRole('button', { name: 'Confirm reset' }));
        expect(await screen.findByText('No matching settings')).toBeVisible();
        expect(writes()[1]).toMatchObject({ revision: 2, changes: [{ name: images.name, value: null }] });
    });

    it('accepts a Dutch decimal comma and keeps the entry across a stale revision without resubmitting', async () => {
        const { user, writes } = mount([data([score])], [{ code: 'settings_changed' }, 409], [{}, 503],
            [data([{ ...score, override: 0.42, active: 0.42 }], 2)], [data([{ ...score, override: 0.8, active: 0.8 }], 3)]);
        await user.type(await screen.findByRole('searchbox'), 'kb min score');
        const d = await open(user, /Minimum relevance score/);
        await change(user, '0,8');
        const submit = d.getByRole('button', { name: 'Save change' });
        await user.click(submit);
        await user.click(await d.findByRole('button', { name: 'Refresh' }));
        expect(await d.findByText(/Could not refresh/)).toBeVisible();
        expect(submit).toBeDisabled();
        await user.click(d.getByRole('button', { name: 'Refresh' }));
        await d.findByText('0.42');
        expect(d.getByRole('textbox')).toHaveValue('0,8');
        expect(writes()).toHaveLength(1);
        await user.click(submit);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(writes()[1]).toMatchObject({ revision: 2, changes: [{ name: score.name, value: 0.8 }] });
    });

    it('shows a saved restart value separately from the active one', async () => {
        const { user } = mount([data([requests])], [data([{ ...requests, override: 40, pending: true }], 2)]);
        const d = await open(user, /Chat requests per user/);
        await change(user, '40');
        expect(d.getByText(/restart every server replica/)).toBeVisible();
        await user.click(d.getByRole('button', { name: 'Save change' }));
        await user.click(await button(/Restart needed/));
        const active = await button(/Chat requests per user/);
        expect(active).toHaveTextContent('60');
        expect(active).toHaveTextContent('After restart 40');
    });

    it('requires an explicit switch choice when the environment cannot be interpreted', async () => {
        const unknown = { ...icons, invalidEnvironment: true };
        const { user, writes } = mount([data([unknown])], [data([{ ...unknown, override: 0, active: 0 }], 2)]);
        const d = await open(user, /Website icons in results/);
        const select = d.getByRole('combobox', { name: /New value/ });
        expect(select).toHaveValue('');
        const save = d.getByRole('button', { name: 'Save change' });
        expect(save).toBeDisabled();
        await user.selectOptions(select, '0');
        await user.click(save);
        await waitFor(() => expect(writes()[0]?.changes).toEqual([{ name: icons.name, value: 0 }]));
    });

    it('recovers from a read failure, lets the user cancel a switch change, and keeps failed edits open', async () => {
        const { user, writes } = mount([{}, 503], [data([icons])], [{}, 500]);
        await user.click(await button('Try again'));
        const first = await open(user, /Website icons in results/);
        await user.click(first.getByRole('switch'));
        await user.keyboard('{Escape}');
        expect(writes()).toHaveLength(0);
        const second = await open(user, /Website icons in results/);
        expect(second.getByRole('switch')).toBeChecked();
        await user.click(second.getByRole('switch'));
        await user.click(second.getByRole('button', { name: 'Save change' }));
        expect(await second.findByRole('alert')).toHaveTextContent('Could not save');
        expect(writes()[0].changes).toEqual([{ name: icons.name, value: 0 }]);
    });
});

describe('Server setting units', () => {
    const size = row('CHAT_DRAFT_FILE_MAX_BYTES', { max: 1024 ** 3 });
    const [byte, kib, mib, gib] = unitsFor(size);

    it('round-trips the current value without relying on a thousands separator', () => {
        for (const locale of ['nl', 'en']) {
            for (const value of [0, 1, 1500, 1024 ** 2, 1024 ** 3 - 1, 1024 ** 3]) {
                for (const unit of [byte, kib, mib, gib]) {
                    expect(parseInput(asInput(value, unit, locale), unit, size)).toBe(value);
                }
            }
        }
        expect(suitableUnit(size, 1500)).toEqual(byte);
        expect(asInput(1.5 * 1024 ** 2, mib, 'nl')).toBe('1,5');
        expect(formatValue(size, 1, key => key?.endsWith('bytes_one') ? 'byte' : 'bytes', 'nl')).toBe('1 byte');
    });

    it('only rounds after unit conversion and never turns a positive input into an unlimited zero', () => {
        expect(parseInput('0,1', mib, size)).toBe(104858);
        expect(parseInput('0,0001', kib, size)).toBeNull();
        expect(parseInput('1,000001', gib, size)).toBeNull();
        for (const input of ['1.5', 'Infinity', '1e3', '-1', '1,2.0', '0x10', ' ', '']) {
            expect(parseInput(input, byte, size)).toBeNull();
        }
    });
});
