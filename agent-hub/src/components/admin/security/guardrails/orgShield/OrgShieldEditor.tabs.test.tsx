import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/helpers', () => ({
    API_BASE: '',
    authFetch: vi.fn(),
}));

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

vi.mock('@/components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ tier: 'enterprise', hasFeature: () => true, hasTier: () => true }),
}));

import OrgShieldEditor from './OrgShieldEditor';
import { renderWithClient } from '@/test/render';
import { authFetch } from '@/utils/helpers';
import { asMock } from '@/test/mocks';

const ORG_ID = 'org-alpha';
const SHIELD = {
    enabled: true,
    capabilities: { pii_tokenize: true, web_search_guard: true, custom_data_types: true, advanced_usage_monitoring: true },
    piiDetectionCategories: ['Email'],
    piiDetectionConfidenceThreshold: 0.7,
    piiDetectionAction: 'block',
    toolPiiPolicy: { external: { blockCategories: [] as string[] }, internal: { blockCategories: [] as string[] } },
};

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

const PATH = '/app/settings/organisation/privacy';
let activity: ReturnType<typeof ok>;
let monitoring: boolean;
let policy: typeof SHIELD & { customDataTypes?: Array<{ id: string; name: string }> };

beforeEach(() => {
    window.history.replaceState({}, '', PATH);
    activity = ok({ summary: { total_calls: 0, pii_events: 0 } });
    monitoring = true;
    policy = SHIELD;
    asMock(authFetch).mockReset();
    asMock(authFetch).mockImplementation(async (url: string, opts) => {
        if (url.includes('/api/usage/integrations/overview')) return activity;
        if (url.includes('/auth/organizations')) return ok([{ id: ORG_ID, name: 'Alpha BV' }]);
        if (url.includes('/ai/config/chat-models-eu')) return ok({});
        if (url.includes('/ai/config')) return ok({ searchProvider: 'serper' });
        if (url.includes('/api/org-privacy-shield/')) {
            if (opts?.method === 'PUT') return ok({ ok: true, config: SHIELD });
            return ok({ ...policy, capabilities: { ...policy.capabilities, advanced_usage_monitoring: monitoring } });
        }
        return ok({});
    });
});

async function renderEditor(props = {}) {
    renderWithClient(<OrgShieldEditor orgId={ORG_ID} {...props} />);
    await screen.findByText('Protection on');
}

async function moreSettings(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Manage settings' }));
    await user.click(screen.getByText('More settings'));
}

describe('Privacy Shield navigation', () => {
    it('lands on a policy summary without a duplicate tab strip or editable switches', async () => {
        await renderEditor();
        expect(screen.getByRole('heading', { name: 'Protection rules' })).toBeVisible();
        expect(screen.getByRole('heading', { name: 'Current policy' })).toBeVisible();
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.queryByRole('switch')).toBeNull();
        expect(window.location.search).toBe('');
    });

    it('counts custom types separately from the built-in catalogue', async () => {
        const custom = 'cdt_0123456789';
        policy = {
            ...SHIELD,
            piiDetectionCategories: ['Email', custom],
            customDataTypes: [{ id: custom, name: 'Fictional project code' }],
            toolPiiPolicy: { ...SHIELD.toolPiiPolicy, external: { blockCategories: ['Email', 'Person', custom] } },
        };
        await renderEditor();
        expect(screen.getByText('3 data types blocked for external tools')).toBeVisible();
        expect(screen.getByText('2 of 21 built-in + 1 custom')).toBeVisible();
        expect(screen.getByText('1 of 21 built-in + 1 custom')).toBeVisible();
        expect(screen.getByText('0 of 21 built-in')).toBeVisible();
    });

    it('separates local detections from the location of other network calls', async () => {
        const user = userEvent.setup();
        activity = ok({
            summary: { total_calls: 338, pii_events: 30, pii_local_count: 30, pii_external_count: 0, pii_unresolved_count: 0, via_network_count: 149 },
            health: { scan_levels: { full: 338 } },
        });
        await renderEditor({ showActivityTab: true });
        expect(await screen.findByText('Personal data detected in 30 tool calls')).toBeVisible();
        expect(screen.getByText('All 30 were listed under your own server.')).toBeVisible();
        expect(screen.getByText('149 of 338 calls used a global network')).toBeVisible();
        expect(screen.queryByText(/carried personal data out|personal data left/i)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Why unknown?' }));
        expect(screen.getByText(/cannot confirm where it was processed/)).toBeVisible();
    });

    it('omits empty detection locations and reports a singular finding', async () => {
        activity = ok({
            summary: { total_calls: 8, pii_events: 1, pii_local_count: 0, pii_external_count: 1, pii_unresolved_count: 0 },
            health: { scan_levels: { full: 8 } },
        });
        await renderEditor({ showActivityTab: true });
        expect(await screen.findByText('Personal data detected in 1 tool call')).toBeVisible();
        expect(screen.getByText('1 external')).toBeVisible();
        expect(screen.queryByText(/0 unresolved/)).toBeNull();
    });

    it.each([
        [0, 0, 'No tool calls recorded in this period'],
        [9, 0, 'No tool scans recorded in this period'],
        [9, 6, 'No personal data detected in the scanned calls'],
    ] as const)('reports %s calls and %s scans without claiming every call was checked', async (total, checked, expected) => {
        activity = ok({ summary: { total_calls: total, pii_events: 0 }, health: { scan_levels: { full: checked } } });
        await renderEditor({ showActivityTab: true });
        expect(await screen.findByText(expected)).toBeVisible();
        if (checked) expect(screen.getByText('6 of 9 calls checked')).toBeVisible();
    });

    it('opens the destination list from the keyboard-accessible activity map', async () => {
        activity = ok({
            summary: { total_calls: 2, pii_events: 0 },
            map: {
                destinations: [{ dest_host: 'reports.example', total: 2, country_code: 'NL' }],
                geo_db: { available: true }, attribution: { text: 'Example map provider' },
            },
        });
        const user = userEvent.setup();
        await renderEditor({ showActivityTab: true });
        const link = await screen.findByRole('button', { name: 'Open the activity map and destination list' });
        // Even before layout or when the atlas is unavailable, the list remains reachable.
        expect(link).toHaveTextContent('Open the activity map and destination list');
        expect(screen.getByText(/Example map provider/)).toBeVisible();
        link.focus();
        await user.keyboard('{Enter}');
        expect(new URLSearchParams(window.location.search).get('tab')).toBe('activity');
    });

    it('shows an unavailable response separately from an empty period', async () => {
        activity = { ...ok({}), ok: false, status: 503 };
        await renderEditor({ showActivityTab: true });
        expect(await screen.findByText('Activity could not be loaded')).toBeVisible();
        expect(screen.queryByText(/No tool calls recorded/)).toBeNull();
        expect(screen.queryByRole('button', { name: /Open the activity map/ })).toBeNull();
    });

    it('does not open a deep link or request activity after a plan downgrade', async () => {
        monitoring = false;
        window.history.replaceState({}, '', PATH + '?tab=activity');
        await renderEditor({ showActivityTab: true });
        expect(screen.getByText('Activity reporting')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'View activity' })).toBeNull();
        expect(asMock(authFetch).mock.calls.filter(([url]) => String(url).includes('/api/usage/'))).toHaveLength(0);
    });

    it('focuses the external IBAN rule and returns focus to Manage settings', async () => {
        const user = userEvent.setup();
        await renderEditor();
        const ruleLink = screen.getByRole('button', { name: 'Review tool rules' });
        ruleLink.focus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('switch', { name: 'Block IBANs in external tools' })).toHaveFocus();
        expect(window.location.pathname).toBe(PATH);
        expect(new URLSearchParams(window.location.search).get('tab')).toBe('settings');
        const allRules = screen.getByRole('button', { name: 'All tool rules' });
        allRules.focus();
        await user.keyboard('{Enter}');
        expect(screen.getByRole('radiogroup', { name: /How strict should we be/ })).toBeVisible();
        expect(screen.getByRole('region', { name: 'Privacy Shield sections' })).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Privacy Shield settings' }));
        await user.click(screen.getByRole('button', { name: 'Overview' }));
        expect(screen.getByRole('button', { name: 'Manage settings' })).toHaveFocus();
    });

    it('reveals expanded safeguards and keeps keyboard focus on the disclosure', async () => {
        const user = userEvent.setup();
        await renderEditor();
        await user.click(screen.getByRole('button', { name: 'Manage settings' }));
        const summary = screen.getByText('Search categories', { selector: 'summary' });
        const details = summary.closest('details')!;
        details.scrollIntoView = vi.fn();
        await user.click(summary);
        await waitFor(() => expect(details.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }));
        expect(summary).toHaveFocus();
        expect(screen.getByText('Choose categories')).toBeVisible();
        await user.tab();
        expect(within(details).getAllByRole('switch')[0]).toHaveFocus();
        await user.click(summary);
        await waitFor(() => expect(details).not.toHaveAttribute('open'));
        expect(details.scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('routes to advanced panes without rewriting the path', async () => {
        const user = userEvent.setup();
        await renderEditor();
        await moreSettings(user);
        await user.click(screen.getByRole('button', { name: 'Leaving your org' }));
        expect(window.location.pathname).toBe(PATH);
        expect(new URLSearchParams(window.location.search).get('tab')).toBe('outbound');
        expect(screen.getByText('Check before sending')).toBeVisible();
        expect(screen.queryByText('When we find personal data')).toBeNull();
    });

    it.each([
        ['detection', 'How strict should we be?'],
        ['processing', 'When we find personal data'],
        ['outbound', 'Check before sending'],
        ['nonsense', 'Current policy'],
    ])('honours the existing %s deep link', async (tab, text) => {
        window.history.replaceState({}, '', PATH + '?tab=' + tab);
        await renderEditor();
        const target = tab === 'detection' ? screen.getByRole('radiogroup', { name: text }) : screen.getByText(text);
        expect(target).toBeVisible();
    });

    it('keeps Help inside the app and offers a link to the matrix', async () => {
        const user = userEvent.setup();
        await renderEditor();
        await moreSettings(user);
        const help = screen.getByRole('button', { name: 'How this works' });
        expect(help.tagName).toBe('BUTTON');
        await user.click(help);
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent(/step 4 replaces the default action in step 3/i);
        expect(dialog).toHaveTextContent(/internal models excluded/i);
        expect(dialog).toHaveTextContent(/LOWER percentage finds MORE/i);
        await user.click(within(dialog).getByRole('button', { name: /Open the matrix/ }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('radiogroup', { name: /How strict should we be/ })).toBeVisible();
    });

    it('leaves the URL alone when the host manages its own tabs', async () => {
        const user = userEvent.setup();
        await renderEditor({ urlParam: null });
        await moreSettings(user);
        await user.click(screen.getByRole('button', { name: 'Leaving your org' }));
        expect(screen.getByText('Check before sending')).toBeVisible();
        expect(window.location.search).toBe('');
    });
});
