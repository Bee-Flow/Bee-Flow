/**
 * The usage dashboard and a breakdown screen against canned server answers:
 * what they load with which range, the licence gate on the non-overview
 * reports, and who is turned away.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React, { type ReactElement } from 'react';

import { ApiError, api } from '@/core/api/client';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';
import { ToastProvider } from '@/shared/ui';

import { OrgUsageReportScreen } from './OrgUsageReportScreen';
import { OrgUsageScreen } from './OrgUsageScreen';

jest.setTimeout(30_000);

const mockPush = jest.fn();
const mockState = { isOrgAdmin: true, licensed: true };

// The org context is the only thing this feature asks of features/org.
jest.mock('@/features/org', () => ({
    OrgLockedScreen: jest.requireActual('@/features/org/components/OrgLockedScreen').OrgLockedScreen,
    useOrgContext: () => ({ orgId: 'o1', isOrgAdmin: mockState.isOrgAdmin, isSelfHosted: false, isNcOrg: false }),
}));
jest.mock('@/core/access', () => {
    const open = { visible: true, locked: false, reason: null };
    const hidden = { visible: false, locked: false, reason: 'upgrade' };
    return { ...jest.requireActual('@/core/access'), useGate: () => (mockState.licensed ? open : hidden) };
});
jest.mock('@/core/api/client', () => {
    const verbs = ['get', 'post', 'put', 'patch', 'delete'] as const;
    return { ...jest.requireActual('@/core/api/client'), api: Object.fromEntries(verbs.map((v) => [v, jest.fn()])) };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

const SUMMARY = {
    range: { days: 30, relative: true },
    members: { total: 12, aiActive: 5, seenOnly: 3, dormant: 2, never: 1, newInPeriod: 1, seats: { used: 12, max: 20 } },
    makers: { total: 2, newInPeriod: 0 },
    spend: { cost: 4, calls: 120, people: 5, perActiveMember: 0.8 },
    adoptionRate: 42,
    prev: { aiActive: 4, adoptionRate: 33, cost: 8 },
    partial: false,
};

const ANSWERS: Record<string, unknown> = {
    '/api/usage/summary': { total_calls: '120', total_tokens: '5000', total_estimated_cost: '3.5', combined_total_cost: 4, azure_services_total_cost: 0.5, unique_users: '4', total_input_cost: 1, total_output_cost: 2.5 },
    '/api/usage/timeline': [{ period: '2026-09-20', estimated_cost: '1' }, { period: '2026-09-21', estimated_cost: '3' }],
    '/api/usage/azure-services/summary': { total_cost: 0.5 },
    '/api/usage/azure-services/by-type': [{ service_type: 'doc_intelligence', total_cost: 0.5 }],
    '/api/usage/users': [{ user_id: 'u1', display_name: 'Bea', calls: 80, total_tokens: 3000, estimated_cost: 3 }],
    '/api/usage/models': [
        { model: 'openai/gpt-5-2026-01-01', calls: 120, total_tokens: 5000, estimated_cost: 3.5 },
        { model: null, calls: 2, total_tokens: 10, estimated_cost: 0.1 },
    ],
    '/api/subscriptions/orgs/o1': { billing: { plan_currency: 'EUR' }, effective_limits: { max_cost_per_month: 100 }, current_usage: { cost: 30 } },
    '/api/usage/adoption/summary': SUMMARY,
    '/api/usage/adoption/areas': {
        areas: [{ area: 'agents', calls: 100, cost: 3, people: 4, sources: [] }, { area: 'knowledge', calls: 20, cost: 1, people: 2, sources: [] }],
        timeline: { weeks: [{ week: '2026-W38', complete: true, total: 4, byArea: { agents: 3, knowledge: 1 } }] },
    },
    '/api/usage/adoption/studio': {
        kinds: [{ kind: 'agent', total: 4, published: 3, makers: 2, usage: { events: 0, people: 0, label: 'conversations' }, cost: 0, deltaPct: null }],
    },
    '/api/usage/adoption/groups': { groups: [{ id: 'g1', name: 'Sales', source: 'local', members: 8, aiActive: 4, adoptionRate: 50, makers: 1, cost: 3, topArea: 'agents' }], folded: null },
    '/api/usage/adoption/people': {
        reveal: false, auditRecorded: true, total: 1, nextCursor: null,
        people: [{ id: 'x1', name: 'Member · K7Q2', role: 'member', groups: [], lastSeenAt: null, status: 'never', cost: 0, areas: [], built: {} }],
    },
    '/api/feedback/org': [
        { id: 'f1', rating: 'down', comment: 'Wrong answer', person: { id: 'p1', name: 'Member · K7Q2' }, created_at: '2026-09-21T10:00:00Z' },
        { id: 'f2', rating: 'up', comment: null, person: null, created_at: '2026-09-21T11:00:00Z' },
    ],
    '/api/feedback/org/summary': { total: '2', thumbs_up: '1', thumbs_down: '1', with_comments: '1' },
    '/api/terminations/org/summary': { total: 3, by_type: { max_tokens: 1, max_iterations: 0, error: 2, aborted: 0 } },
    '/api/terminations/org/timeline': { rows: [{ period: '2026-09-21', termination_type: 'error', count: 2 }], interval: 'day' },
    '/api/terminations/org': { rows: [{ id: 9, timestamp: '2026-09-21T10:00:00Z', termination_type: 'error', agent_id: 'a1', agent_name: 'Scout', error_code: 'E_LIMIT' }] },
    '/api/terminations/org/by-agent': { rows: [{ agent_id: 'a1', agent_name: 'Scout', total: 3, errors: 2 }] },
};

beforeEach(() => {
    jest.clearAllMocks();
    mockState.isOrgAdmin = true;
    mockState.licensed = true;
    (api.get as jest.Mock).mockImplementation((path: string) => Promise.resolve(ANSWERS[path] ?? null));
});

const renderScreen = (ui: ReactElement) => renderWithProviders(<ToastProvider>{ui}</ToastProvider>);
const queryOf = (path: string) => (api.get as jest.Mock).mock.calls.filter(([p]) => p === path).map(([, opts]) => opts.query);

describe('OrgUsageScreen', () => {
    it('turns away someone who is not an org admin', async () => {
        mockState.isOrgAdmin = false;
        await renderScreen(<OrgUsageScreen />);
        expect(screen.getByText('Organisation reports are for administrators')).toBeTruthy();
        expect(api.get).not.toHaveBeenCalled();
    });

    it('opens on the Overview: key figures with their change, what needs attention, the top models', async () => {
        await renderScreen(<OrgUsageScreen />);
        expect(await screen.findByTestId('kpi-spend')).toBeTruthy();
        expect(await screen.findByText('gpt-5')).toBeTruthy();
        expect(screen.getByText('↓ 50%')).toBeTruthy();
        expect(screen.getByText('42%')).toBeTruthy();
        expect(await screen.findByTestId('attention-dormant')).toBeTruthy();
        expect(screen.getByTestId('attention-unknown-model')).toBeTruthy();
        expect(await screen.findByTestId('area-agents')).toBeTruthy();
        expect(queryOf('/api/usage/summary')[0]).toEqual(expect.objectContaining({ days: 30, startDate: expect.any(String), endDate: expect.any(String) }));
        expect(queryOf('/api/usage/timeline')[0]).toEqual(expect.objectContaining({ days: 30, interval: 'day' }));
        expect(queryOf('/api/usage/adoption/summary')[0]).toEqual({ days: 30 });
        await fireEvent.press(screen.getByTestId('range-all'));
        await waitFor(() => expect(queryOf('/api/usage/summary')).toContainEqual({ days: 3650 }));
    });

    it('offers only the Overview without advanced_usage_monitoring, and reads no adoption or quality report', async () => {
        mockState.licensed = false;
        await renderScreen(<OrgUsageScreen />);
        expect(await screen.findByTestId('kpi-spend')).toBeTruthy();
        expect(screen.queryByText('Adoption')).toBeNull();
        expect(screen.queryByText('Spend')).toBeNull();
        expect(screen.queryByText('Quality')).toBeNull();
        expect(screen.queryByTestId('kpi-members')).toBeNull();
        expect(api.get).not.toHaveBeenCalledWith('/api/feedback/org', expect.anything());
        expect(api.get).not.toHaveBeenCalledWith('/api/usage/adoption/summary', expect.anything());
    });

    it('shows the Spend tab with its budget, views and a link to the full report', async () => {
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByText('Spend'));
        expect(await screen.findByTestId('spend-hero')).toBeTruthy();
        expect(screen.getByText('€30.00 of €100.00')).toBeTruthy();
        expect(await screen.findByText('gpt-5')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('spend-sub-people'));
        expect(await screen.findByText('Bea')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('report-users'));
        expect(mockPush).toHaveBeenCalledWith('/org/usage/users?range=30d');
        await fireEvent.press(screen.getByTestId('spend-sub-services'));
        await fireEvent.press(await screen.findByTestId('report-azure'));
        expect(mockPush).toHaveBeenCalledWith('/org/usage/azure?range=30d');
    });

    it('shows the Adoption tab: hero, Studio, groups, areas, and people that stay pseudonymous until revealed', async () => {
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByText('Adoption'));
        expect(await screen.findByTestId('adoption-hero')).toBeTruthy();
        expect(await screen.findByTestId('studio-agent')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('adoption-sub-groups'));
        expect(await screen.findByTestId('group-g1')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('adoption-sub-areas'));
        expect(await screen.findByTestId('area-agents')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('adoption-sub-people'));
        expect(await screen.findByText('Member · K7Q2')).toBeTruthy();
        expect(queryOf('/api/usage/adoption/people').every((q) => q.reveal === undefined)).toBe(true);
        expect(queryOf('/api/usage/adoption/people')[0]).toEqual(expect.objectContaining({ days: 30, limit: 200, cursor: 0 }));
        await fireEvent.press(screen.getByTestId('reveal-show'));
        await waitFor(() => expect(queryOf('/api/usage/adoption/people')).toContainEqual(expect.objectContaining({ reveal: 'true' })));
    });

    it('shows Quality: approval, stops, feedback for the window, and an audited reveal of the names', async () => {
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByText('Quality'));
        expect(await screen.findByTestId('approval-card')).toBeTruthy();
        expect(await screen.findByTestId('terminations-card')).toBeTruthy();
        expect(await screen.findByText('👎 Wrong answer')).toBeTruthy();
        expect(queryOf('/api/feedback/org')[0]).toEqual({ startDate: expect.any(String), endDate: expect.any(String) });
        await fireEvent.press(screen.getByTestId('feedback-filter-positive'));
        expect(screen.queryByText('👎 Wrong answer')).toBeNull();

        await fireEvent.press(screen.getByTestId('reveal-show'));
        await waitFor(() => expect(queryOf('/api/feedback/org')).toContainEqual(expect.objectContaining({ reveal: 'true' })));
        expect(queryOf('/api/terminations/org').every((q) => q.reveal === undefined)).toBe(true);

        await fireEvent.press(await screen.findByTestId('quality-sub-terminations'));
        expect(await screen.findByText('Scout · E_LIMIT')).toBeTruthy();
        expect(queryOf('/api/terminations/org')[0]).toEqual(expect.objectContaining({ limit: 200 }));
        expect(queryOf('/api/terminations/org/timeline')[0]).toEqual(expect.objectContaining({ interval: 'day' }));
    });

    it('says so, and shows no names, when the audit log could not record a reveal', async () => {
        (api.get as jest.Mock).mockImplementation((path: string, opts: { query?: Record<string, string> }) => {
            if (path === '/api/feedback/org' && opts.query?.reveal === 'true') {
                return Promise.reject(new ApiError('audit', { status: 503, body: { code: 'audit_unavailable' } }));
            }
            return Promise.resolve(ANSWERS[path] ?? null);
        });
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByText('Quality'));
        await fireEvent.press(await screen.findByTestId('reveal-show'));
        expect(await screen.findByText('Names not revealed')).toBeTruthy();
        expect(screen.queryByText('👎 Wrong answer')).toBeNull();
        await fireEvent.press(screen.getByTestId('reveal-back'));
        expect(await screen.findByText('👎 Wrong answer')).toBeTruthy();
    });

    it('offers a way back to the pseudonymous list when a reveal fails for another reason, without retrying it', async () => {
        (api.get as jest.Mock).mockImplementation((path: string, opts: { query?: Record<string, string> }) => {
            if (path === '/api/feedback/org' && opts.query?.reveal === 'true') return Promise.reject(new ApiError('boom', { status: 500 }));
            return Promise.resolve(ANSWERS[path] ?? null);
        });
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByText('Quality'));
        await fireEvent.press(await screen.findByTestId('reveal-show'));
        await fireEvent.press(await screen.findByTestId('reveal-back'));
        expect(await screen.findByText('👎 Wrong answer')).toBeTruthy();
        expect(queryOf('/api/feedback/org').filter((q) => q.reveal === 'true')).toHaveLength(1);
    });

    it('ends a reveal when the other list is opened', async () => {
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByText('Quality'));
        await fireEvent.press(await screen.findByTestId('reveal-show'));
        await waitFor(() => expect(screen.getByTestId('names-shown')).toBeTruthy());
        await fireEvent.press(screen.getByTestId('quality-sub-terminations'));
        await screen.findByText('Scout · E_LIMIT');
        expect(queryOf('/api/terminations/org').every((q) => q.reveal === undefined)).toBe(true);
        expect(screen.getByTestId('names-hidden')).toBeTruthy();
    });

    it('opens the tab and view a tile names', async () => {
        await renderScreen(<OrgUsageScreen />);
        await fireEvent.press(await screen.findByTestId('attention-dormant'));
        expect(await screen.findByTestId('adoption-hero')).toBeTruthy();
        expect(await screen.findByText('Member · K7Q2')).toBeTruthy();
    });
});

describe('OrgUsageReportScreen', () => {
    it('lists every row of the report for the range it was opened with', async () => {
        await renderScreen(<OrgUsageReportScreen report="users" range="7d" />);
        expect(await screen.findByText('Bea')).toBeTruthy();
        expect(screen.getByText('Top Users')).toBeTruthy();
        expect(queryOf('/api/usage/users')[0]).toEqual(expect.objectContaining({ days: 7 }));
    });

    it('says so for a report that does not exist, and turns away a member', async () => {
        await renderScreen(<OrgUsageReportScreen report="safety" range={undefined} />);
        expect(screen.getByText('There is no such report')).toBeTruthy();
        mockState.isOrgAdmin = false;
        await renderScreen(<OrgUsageReportScreen report="users" range="7d" />);
        expect(screen.getByText('Organisation reports are for administrators')).toBeTruthy();
    });
});
