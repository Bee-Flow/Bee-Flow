// The Cowork page (./CoworkPage.tsx): one library of assignments with one primary button, "Waiting for you", the
// filters, a running row that says its step and can be stopped, and "New assignment" in three steps that ends with a
// visible test result before "Turn on". The network is the seam (a recording fetch); no module is mocked.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { EntitlementsProvider } from '../licensing/EntitlementsContext';
import CoworkPage from './CoworkPage';
import type { CoworkItem } from '@/api/cowork.types';

const ITEM: CoworkItem = {
    id: 'w1', title: 'Weekly digest', prompt: 'Summarise the week', isActive: true, repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00',
    nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), lastStatus: 'success', lastRunAt: new Date().toISOString(), runCount: 3,
};
const PAUSED: CoworkItem = { ...ITEM, id: 'p1', title: 'Invoice check', isActive: false };
const RUNNING: CoworkItem = { ...ITEM, id: 'r1', title: 'Inbox sorting', lastStatus: 'running', currentRunStartedAt: new Date().toISOString(), planId: 'plan-1' };
const NO_PLAN = { automationId: null, draft: null, approved: null, widens: [], upToDate: true };
const TESTED = {
    automationId: 'auto-1', approved: null, widens: [], upToDate: false,
    draft: { view: { steps: [], runOrder: [] }, permissions: {}, findings: [], fingerprint: 'fp-1', recipients: { s3: 'owner' } },
    tried: { status: 'passed', current: true, required: true, blocksApproval: false, summary: { reads: [{ title: 'Meetings', items: 4 }], ai: 1, held: 1 }, problems: [], rounds: 1 },
    triedResult: { stepId: 's3', title: 'Your week', text: 'Four meetings, two decisions.' },
};
const SENTENCE = 'Every Monday at 09:00, summarise last week’s meetings and send it to me.';

let calls: RecordedCall[];
interface Serve { items?: CoworkItem[]; needs?: unknown[]; approvals?: number; decided?: number }
function serve({ items = [ITEM], needs = [], approvals = 0, decided = 0 }: Serve = {}) {
    calls = stubRecordingFetch(({ url, method }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path.endsWith('/my-entitlements')) return jsonResponse({ tier: 'full', effective: { core: ['automations'] } });
        if (path === '/api/cowork' && method === 'GET') return jsonResponse({ schedules: items, maxSchedules: 10 });
        if (path === '/api/cowork' && method === 'POST') return jsonResponse({ ...ITEM, id: 'a1', title: 'Summarise last week’s meetings', runCount: 0, lastRunAt: null, lastStatus: null });
        if (path === '/api/cowork/compose') {
            return jsonResponse({ title: 'Summarise last week’s meetings', prompt: 'Summarise last week’s meetings and send the summary to me.', repeatInterval: 'weekly',
                daysOfWeek: ['mon'], timeOfDay: '09:00', delivery: { quote: 'send it to me', to: ['me'] } });
        }
        if (path === '/api/cowork/a1/plan/make') return new Response('event: done\ndata: {"summary":"ok","state":{"automationId":"auto-1"}}\n\n', { headers: { 'content-type': 'text/event-stream' } });
        if (path === '/api/cowork/a1/plan' && method === 'GET') return jsonResponse(TESTED);
        if (path === '/api/cowork/a1/plan/approve') return jsonResponse({ ...TESTED, upToDate: true });
        if (path === '/api/cowork/r1/runs') return jsonResponse({ runs: [{ id: 'run-9', status: 'running', startedAt: new Date().toISOString() }], total: 1 });
        if (path === '/api/cowork/r1/runs/run-9/trace') {
            return jsonResponse({ runId: 'run-9', planVersion: 1, recorded: true, done: false, durationMs: null,
                steps: ['passed', 'running', 'pending', 'pending'].map((status, i) => ({ id: `s${i}`, title: `Step ${i}`, kind: 'action', effect: 'reads', status, depth: 0, durationMs: null, held: false, error: null, preview: null })) });
        }
        if (path === '/api/cowork/r1/stop') return jsonResponse({ stopped: true });
        if (path === '/api/cowork/needs-you') return jsonResponse({ needs });
        if (path === '/api/automation/approvals/facets') return jsonResponse({ facets: { status: { pending: approvals, approved: decided } } });
        if (path === '/api/cowork/home') return jsonResponse({ how: {}, today: [], cost: null });
        if (path === '/api/cowork/shared') return jsonResponse({ items: [] });
        if (path.endsWith('/runs')) return jsonResponse({ runs: [], total: 0 });
        if (path.endsWith('/plan')) return jsonResponse(NO_PLAN);
        return jsonResponse({});
    });
}
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

const pathOf = (c: RecordedCall) => new URL(c.url, 'http://x').pathname;
const posted = (p: string) => calls.find((c) => c.method === 'POST' && pathOf(c) === p);
const ADMIN = { id: 'u1', organizationId: 'o1', orgRole: 'org_admin' };
const MEMBER = { id: 'u1', organizationId: 'o1', orgRole: 'member' };

beforeAll(async () => {
    await Promise.all([import('./task/CoworkTaskView'), import('./assignments/NewAssignment'), import('./panels/CoworkTemplatesPanel')]);
}, 60_000);

function renderPage(user: object | null = MEMBER, onNavigate = vi.fn(), initialCoworkId: string | null = null) {
    renderWithClient(<EntitlementsProvider><CoworkPage user={user} onNavigate={onNavigate} initialCoworkId={initialCoworkId} /></EntitlementsProvider>);
    return { onNavigate, user: userEvent.setup() };
}

describe('the Cowork library', () => {
    it('is one screen with one primary button: no orb, no Advanced, no second input', async () => {
        serve();
        renderPage();
        expect(await screen.findByRole('heading', { level: 1, name: 'Cowork' })).toBeVisible();
        await screen.findByText('Weekly digest');
        expect(screen.getAllByRole('button', { name: 'New assignment' })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Advanced' })).toBeNull();
        expect(screen.queryAllByRole('textbox')).toHaveLength(0);
        expect(document.querySelector('.cowork-orb')).toBeNull();
        expect(screen.getByText('Bee does work for you: on a schedule, or when something happens.')).toBeVisible();
    });

    it('opens an assignment as its item page, says so in the address, and "Cowork" goes back', async () => {
        serve();
        const { user, onNavigate } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'Weekly digest' }));
        expect(onNavigate).toHaveBeenLastCalledWith('cowork/w1');
        expect(await screen.findByRole('tab', { name: 'Overview', selected: true })).toBeVisible();
        await user.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('button', { name: 'Cowork' }));
        expect(onNavigate).toHaveBeenLastCalledWith('cowork');
        expect(await screen.findByRole('button', { name: 'New assignment' })).toBeVisible();
    });

    it('filters: Paused shows only what is paused, On the rest', async () => {
        serve({ items: [ITEM, PAUSED] });
        const { user } = renderPage();
        await screen.findByText('Invoice check');
        await user.click(screen.getByRole('button', { name: 'Paused' }));
        expect(screen.queryByText('Weekly digest')).toBeNull();
        expect(screen.getByText('Invoice check')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'On' }));
        expect(screen.getByText('Weekly digest')).toBeVisible();
        expect(screen.queryByText('Invoice check')).toBeNull();
    });

    it('lists what waits under "Waiting for you", approvals included, with one count', async () => {
        serve({ needs: [{ kind: 'review', itemId: 'w1', title: 'Weekly digest', runId: 'run-1', since: null, reason: 'Which week?', plan: null }], approvals: 2 });
        renderPage();
        expect(await screen.findByRole('heading', { name: 'Waiting for you (3)' })).toBeVisible();
        expect(screen.getByText('2 approvals wait for you')).toBeVisible();
    });

    it('the approvals line opens the Approvals page', async () => {
        serve({ approvals: 2 });
        const { user } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'Review: 2 approvals wait for you' }));
        expect(window.location.pathname).toBe('/app/studio/approvals');
    });

    it('with every approval decided, Approvals stays reachable from the More menu', async () => {
        serve({ decided: 3 });
        const { user } = renderPage();
        await screen.findByText('Weekly digest');
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Approvals' }));
        expect(window.location.pathname).toBe('/app/studio/approvals');
    });

    it('a running assignment says its step, and can be stopped on its row', async () => {
        serve({ items: [RUNNING] });
        const { user } = renderPage();
        const row = (await screen.findByText('Inbox sorting')).closest('li') as HTMLElement;
        await waitFor(() => expect(row).toHaveTextContent('Running · step 2 of 4'));
        await user.click(within(row).getByRole('button', { name: 'Stop “Inbox sorting”' }));
        await waitFor(() => expect(posted('/api/cowork/r1/stop')).toBeDefined());
    });

    it('offers Admin rules in the More menu to an administrator only', async () => {
        serve();
        const { user } = renderPage(ADMIN);
        await user.click(await screen.findByRole('button', { name: 'More' }));
        expect(await screen.findByRole('menuitem', { name: 'Admin rules' })).toBeVisible();
    });
});

describe('New assignment', () => {
    it('takes three steps from the example sentence, shows the test result, and only then turns it on', async () => {
        serve();
        const { user, onNavigate } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'New assignment' }));
        expect(onNavigate).toHaveBeenLastCalledWith('cowork/new');
        await user.type(await screen.findByLabelText('What should Bee do for you?'), SENTENCE);
        await user.click(screen.getByRole('button', { name: 'Next: review' }));

        const review = await screen.findByTestId('assignment-review');
        expect(within(review).getByText('What it reads')).toBeVisible();
        expect(within(review).getByText('What it sends or changes')).toBeVisible();
        expect(within(review).getByTestId('assignment-review-sends')).toHaveTextContent('Sends the result to You');
        expect(within(review).getByTestId('assignment-review-when')).toHaveTextContent('09:00');
        expect(posted('/api/cowork')).toBeUndefined();
        await user.click(screen.getByRole('button', { name: 'Next: test' }));

        expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
        await user.click(await screen.findByRole('button', { name: 'Start the test' }));
        expect(await screen.findByTestId('assignment-test-result')).toHaveTextContent('Four meetings, two decisions.');
        expect(screen.getByText('It read: Meetings (4)')).toBeVisible();
        const created = posted('/api/cowork');
        expect(created?.body).toMatchObject({ setup: { steps: true, sendsTo: ['me'] } });

        await user.click(screen.getByRole('button', { name: 'Turn on' }));
        await waitFor(() => expect(posted('/api/cowork/a1/plan/approve')?.body).toEqual({ fingerprint: 'fp-1' }));
        await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith('cowork/a1'));
    });

    it('a sentence handed over from chat opens at the review, already read', async () => {
        serve();
        sessionStorage.setItem('beeflow.cowork.handedBrief', JSON.stringify({ brief: SENTENCE, weekday: null }));
        renderPage(MEMBER, vi.fn(), 'new');
        expect(await screen.findByTestId('assignment-review')).toBeVisible();
        expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Review');
    });
});
