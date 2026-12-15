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
    return mountPanel(false, ...responses);
}

function mountPanel(mcp: boolean, ...responses: [unknown, number?][]) {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
        const [body, status = 200] = responses.shift() ?? [data()];
        return Response.json(await body, { status });
    });
    vi.stubGlobal('fetch', fetch);
    render(withQueryClient(<ServerSettingsPanel mcp={mcp} />));
    return {
        user: userEvent.setup(),
        writes: () => fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH')
            .map(([url, init]) => ({ url, ...JSON.parse(String(init?.body)) })),
    };
}

const button = (name: string | RegExp) => screen.findByRole('button', { name });
type User = ReturnType<typeof userEvent.setup>;
const advanced = async (user: User) => user.click(await screen.findByRole('tab', { name: 'Advanced' }));
const open = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    if (!screen.queryByRole('searchbox')) await advanced(user);
    if (!screen.queryByRole('button', { name })) {
        const search = screen.getByRole('searchbox');
        await user.clear(search);
        await user.type(search, name.source);
    }
    await user.click(await button(name));
    return within(await screen.findByRole('dialog'));
};
const change = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const field = screen.getByRole('textbox', { name: 'New value' });
    await user.clear(field);
    await user.type(field, text);
};
afterEach(() => vi.unstubAllGlobals());

const paper = row('DOCUMENT_PAGE_SIZE', {
    group: 'features', kind: 'choice', min: 0, max: 1, options: ['A4', 'Letter'], defaultValue: 0,
});
const mib = 1024 ** 2;
const features = ['ENABLE_MEETING_NOTES', 'ENABLE_TEMPLATES'].map(name =>
    row(name, { group: 'features', kind: 'switch', defaultValue: 1, max: 1 }));
const files = [
    row('CHAT_DRAFT_FILE_MAX_BYTES', { defaultValue: 14.5 * mib, min: 1, max: 145 * mib, restart: true, group: 'chat' }),
    row('DOCUMENTS_FILE_MAX_MB', { defaultValue: 50, max: 1024, restart: true, group: 'files' }),
    row('DRIVE_OPEN_MAX_MB', { defaultValue: 100, max: 1024, group: 'files' }),
];
const chat = [requests, ...['IMAGE_GEN_RPM', 'CHAT_DRAFT_FILE_RPM'].map(name =>
    row(name, { group: 'chat', min: 1, max: 100000, defaultValue: 30, restart: true }))];
const basicRows = [...features, paper, ...files, ...chat, { ...images, environment: null }, icons];
const radio = (name: string) => screen.getByRole('radio', { name });
const general = async (user: User) => user.click(await screen.findByRole('tab', { name: /General/ }));

describe('Server MCP access', () => {
    const servers = ['INTEGRATIONS', 'STUDIO', 'AUTOMATION', 'CMS'].map((name, i) =>
        row(name + '_MCP_ENABLED', { group: 'mcpAccess', kind: 'switch', defaultValue: Number(!i), max: 1 }));

    it('saves only selected servers and restores the installation value', async () => {
        const studio = { ...servers[1], override: 1, active: 1 };
        const { user, writes } = mountPanel(true, [data([...servers, ...basicRows])],
            [data([servers[0], studio, ...servers.slice(2)], 2)], [data(servers, 3)]);
        expect(await screen.findByRole('switch', { name: 'Integrations' })).toBeChecked();
        expect(screen.getAllByRole('switch').filter(el => !el.closest('details'))).toHaveLength(3);
        expect(screen.getByText('Website editor (CMS)')).not.toBeVisible();
        await user.click(screen.getByText('Advanced'));
        expect(screen.getByRole('switch', { name: 'Website editor (CMS)' })).not.toBeChecked();
        expect(screen.getByRole('link', { name: /IP addresses/ })).toHaveAttribute('href', '/app/admin/organisation/mcp-access');
        expect(screen.getByRole('link', { name: /my MCP tokens/ })).toHaveAttribute('href', '/app/settings/security#mcp-tokens');
        await user.click(screen.getByRole('switch', { name: 'Build apps in App Studio' }));
        expect(writes()).toHaveLength(0);
        await user.click(await button('Save changes'));
        expect(await screen.findByText('Changes saved.')).toBeVisible();
        await user.click(await button(/Restore original values for Build apps/));
        await user.click(await button('Save changes'));
        await screen.findByText('Changes saved.');
        expect(writes()).toMatchObject([
            { revision: 1, changes: [{ name: studio.name, value: 1 }] },
            { revision: 2, changes: [{ name: studio.name, value: null }] },
        ]);
    });

    it('explains why an older server offers no switches', async () => {
        mountPanel(true, [data(basicRows)]);
        expect(await screen.findByText(/Update the server/)).toBeVisible();
        expect(screen.queryByRole('switch')).toBeNull();
    });
});

describe('General settings', () => {
    it('shows only six controls and sends a single reviewed batch, including switches and a paper choice', async () => {
        const targets = [0, 0, 1, 25 * mib, 100, 200, 30, 15, 15, 0, 0];
        const changed = basicRows.map((s, i) => ({
            ...s, override: targets[i], active: s.restart ? null : targets[i], pending: s.restart,
        }));
        const { user, writes } = mount([data([...basicRows, score])], [data(changed, 2)]);
        await screen.findByRole('switch', { name: 'Meeting notes' });
        expect(screen.getAllByRole('switch')).toHaveLength(2);
        expect(screen.getAllByRole('radiogroup')).toHaveLength(4);
        expect(screen.queryByText(/CHAT_DRAFT|KB_MIN|SESSION_SECRET/)).toBeNull();
        expect(radio('A4')).toBeChecked();
        expect(screen.getAllByRole('radio', { name: 'Normal', checked: true })).toHaveLength(2);
        for (const control of screen.getAllByRole('switch')) await user.click(control);
        for (const option of ['Letter', 'Large', 'Low', 'Text']) await user.click(radio(option));
        expect(screen.getByText(/Chat attachments 25 MiB/)).toHaveTextContent('Documents 100 MB');
        expect(screen.getByText(/30 messages/)).toHaveTextContent('15 uploads');
        await user.click(screen.getByText('Review 11 changes'));
        expect(screen.getByText('Images per web search')).toBeVisible();
        expect(screen.getAllByText('After restart')).toHaveLength(5);
        expect(writes()).toHaveLength(0);
        await user.click(await button('Save changes'));
        expect(await button('Restart needed (5)')).toBeVisible();
        expect(writes()).toEqual([expect.objectContaining({
            revision: 1, changes: basicRows.map(({ name }, i) => ({ name, value: targets[i] })),
        })]);
        expect(screen.getByText(/In use now · Chat attachments 14.5 MiB/)).toHaveTextContent('Connected folders 200 MB');
        expect(screen.queryByText('Save changes')).toBeNull();
    });

    it('preserves custom installation limits through other edits and opens only the related controls', async () => {
        const rows = [...features, { ...requests, environment: 40 }, ...chat.slice(1)];
        const { user, writes } = mount([data(rows)], [data([{ ...features[0], active: 0, override: 0 }, ...rows.slice(1)], 2)]);
        expect(await screen.findByText('Custom')).toBeVisible();
        expect(screen.queryByRole('radio', { checked: true })).toBeNull();
        await user.click(radio('High'));
        expect(screen.getByText(/120 messages/)).toBeVisible();
        await user.click(await button('Undo changes for Chat usage per minute'));
        expect(screen.getByText(/40 messages/)).toBeVisible();
        await user.click(screen.getByRole('switch', { name: 'Meeting notes' }));
        await user.click(await button('Adjust Chat usage per minute separately'));
        expect(screen.getByText(/General has unsaved changes/)).toBeVisible();
        expect(screen.getAllByRole('button', { name: /Edit$/ })).toHaveLength(3);
        await user.click(await button('All topics'));
        await user.type(screen.getByRole('searchbox'), 'Chat usage per minute');
        expect(screen.getAllByRole('button', { name: /Edit$/ })).toHaveLength(3);
        expect(screen.queryByText('Meeting notes')).toBeNull();
        await general(user);
        await user.click(await button('Save changes'));
        expect(await screen.findByText('Changes saved.')).toBeVisible();
        expect(writes()[0].changes).toEqual([{ name: 'ENABLE_MEETING_NOTES', value: 0 }]);
        expect(screen.getByText('Custom')).toBeVisible();
    });

    it('stages resets to installation values and only clears the overrides on save', async () => {
        const custom = { ...images, active: 6, override: 6 };
        const { user, writes } = mount([data([custom, icons])], [data([images, icons], 2)]);
        const restore = 'Restore original values for Web search results';
        await user.click(await button(restore));
        expect(screen.getByText(/up to 3 images/)).toBeVisible();
        await user.click(await button('Cancel'));
        expect(radio('Images')).toBeChecked();
        expect(writes()).toHaveLength(0);
        await user.click(await button(restore));
        await user.click(await button('Save changes'));
        await screen.findByText('Changes saved.');
        expect(writes()[0].changes).toEqual([{ name: images.name, value: null }]);
        expect(screen.queryByRole('button', { name: restore })).toBeNull();
    });

    it('requires a new review after a conflict and leaves matching values inherited', async () => {
        const latest = { ...images, environment: 5 };
        const { user, writes } = mount([data([images, icons])], [{}, 409], [data([latest, icons], 2)],
            [data([{ ...latest, override: 0, active: 0 }, icons], 3)]);
        await user.click(await screen.findByRole('radio', { name: 'Icons' }));
        await user.click(await button('Save changes'));
        await screen.findByText(/Settings have changed/);
        expect(await button('Save changes')).toBeDisabled();
        await user.click(await button('Compare changes'));
        await screen.findByText(/Check your entry/);
        expect(screen.getByText('5')).toBeVisible();
        expect(writes()).toHaveLength(1);
        await user.click(await button('Save changes'));
        await screen.findByText('Changes saved.');
        expect(writes()[1]).toMatchObject({ revision: 2, changes: [{ name: images.name, value: 0 }] });
    });

    it('never applies an incomplete group, and supports cancelling an already pending change', async () => {
        const pending = { ...requests, override: 120, pending: true };
        const { user, writes } = mount([data([files[0], pending, ...chat.slice(1)])], [data(chat, 2)]);
        expect(await button('Restart needed (1)')).toBeVisible();
        expect(screen.queryByText('File size limits')).toBeNull();
        await user.click(radio('Normal'));
        await user.click(screen.getByText('Review 1 change'));
        expect(screen.getByText('Cancels the pending change')).toBeVisible();
        expect(screen.getByText(/keep the current value/)).toBeVisible();
        await user.click(await button('Save changes'));
        await screen.findByText('Changes saved.');
        expect(writes()[0].changes).toEqual([{ name: requests.name, value: null }]);
        expect(screen.queryByText(/Restart needed/)).toBeNull();
    });
});

describe('Server settings', () => {
    it('opens topics in Advanced, keeps technical names behind details and never offers to edit secrets', async () => {
        const { user, writes } = mount();
        expect(await screen.findByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByRole('searchbox')).toBeNull();
        await advanced(user);
        await user.click(await button('Knowledge bases'));
        expect(await button(/Minimum relevance score/)).not.toHaveTextContent('KB_MIN_SCORE');
        const d = await open(user, /Minimum relevance score/);
        expect(d.getByText('KB_MIN_SCORE')).not.toBeVisible();
        await user.click(d.getByText('Technical details'));
        expect(d.getByText('KB_MIN_SCORE')).toBeVisible();
        await user.keyboard('{Escape}');
        await user.click(await button('All topics'));
        await user.type(screen.getByRole('searchbox'), 'session secret');
        expect(screen.getByText('SESSION_SECRET')).toBeVisible();
        expect(screen.queryByRole('button', { name: /\bEdit\b/ })).toBeNull();
        await user.click(await button(/Installation/));
        expect(screen.getByRole('searchbox')).toHaveValue('session secret');
        expect(screen.queryByText('IONOS_API_KEY')).toBeNull();
        await user.click(await button('Clear filters'));
        await user.click(await button(/Installation/));
        await user.click(await button('AI providers'));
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
        await user.click(await button('Clear filters'));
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
        expect(await screen.findByText('Changes saved.')).toBeVisible();
        expect(writes()).toEqual([{ url: expect.stringMatching(/\/api\/admin\/server-settings$/), revision: 1, changes: [{ name: images.name, value: 0 }] }]);
        await user.click(await button(/Saved here/));
        expect(await button(/Images per web search/)).toHaveTextContent('Dashboard');
        const edit = await open(user, /Images per web search/);
        await user.click(edit.getByRole('button', { name: 'Remove dashboard override' }));
        expect(edit.getByText(/Use 3 from the installation/)).toBeVisible();
        await user.click(edit.getByRole('button', { name: 'Confirm reset' }));
        expect(await screen.findByText('No matching settings')).toBeVisible();
        expect(writes()[1]).toMatchObject({ revision: 2, changes: [{ name: images.name, value: null }] });
    });

    it('accepts a Dutch decimal comma and keeps the entry across a stale revision without resubmitting', async () => {
        const { user, writes } = mount([data([score])], [{ code: 'settings_changed' }, 409], [{}, 503],
            [data([{ ...score, override: 0.42, active: 0.42 }], 2)], [data([{ ...score, override: 0.8, active: 0.8 }], 3)]);
        await advanced(user);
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
