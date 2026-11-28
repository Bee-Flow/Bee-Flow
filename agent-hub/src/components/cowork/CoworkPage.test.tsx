// The Cowork page (./CoworkPage.tsx): Bee on top (the orb with "Ask Bee") and the library of assignments under her,
// with "Waiting for you", the filters, a running row that says its step and can be stopped; "New assignment" puts the
// cursor in Bee's input, and "Set it up yourself" is the three-step form that ends with a visible test result before
// "Turn on". A page says so in the address and gives the focus back to what opened it. The introduction plays once.
// The network is the seam (a recording fetch); no module is mocked.
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { EntitlementsProvider } from '../licensing/EntitlementsContext';
import CoworkPage from './CoworkPage';
import { softClasses } from './crisp.testkit';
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
const TEMPLATE = { id: 't1', title: 'Monday summary', brief: 'Every Monday, summarise last week’s meetings', repeatInterval: 'weekly', hasPlan: false, createdAt: null, mine: false };
const SENTENCE = 'Every Monday at 09:00, summarise last week’s meetings and send it to me.';
// A new assignment that waits for its steps (server usecases/coworkSetup.mts): Bee then sets them up and tests them.
const CREATED = { ...ITEM, id: 'a1', title: 'Summarise last week’s meetings', runCount: 0, lastRunAt: null, lastStatus: null, setup: { steps: 'wanted', cause: null, since: null, sendsTo: null, askFirst: null, canUndo: false } };

let calls: RecordedCall[];
interface Serve {
    items?: CoworkItem[]; needs?: unknown[]; approvals?: number; decided?: number; shared?: boolean;
    /** What Bee makes of a sentence on the home (POST /api/cowork/home/intent). */
    homeIntent?: (body: unknown) => Response;
    /** What Bee answers about the opened assignment. */
    taskReply?: () => Response;
}
function serve({ items = [ITEM], needs = [], approvals = 0, decided = 0, shared = false, homeIntent, taskReply }: Serve = {}) {
    calls = stubRecordingFetch(({ url, method, body }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path.endsWith('/my-entitlements')) return jsonResponse({ tier: 'full', effective: { core: ['automations'] } });
        if (path === '/api/cowork/home/intent' && homeIntent) return homeIntent(body);
        if (path === '/api/cowork/shared') return jsonResponse({ items: shared ? [{ ...ITEM, id: 's1', title: 'Planning', ownerName: 'Noor', role: 'viewer' }] : [] });
        if (shared && path === '/api/cowork/shared/s1') return jsonResponse({ item: { ...ITEM, id: 's1', title: 'Planning' }, runs: [], role: 'viewer' });
        if (shared && path === '/api/cowork/s1/conversation') return jsonResponse({ action: 'answer', answer: 'Noor shared the current planning.' });
        if (path === '/api/cowork/w1/conversation') return taskReply?.() ?? jsonResponse({ action: 'answer', answer: 'Your digest is ready.', instruction: '' });
        if (path === '/api/cowork' && method === 'GET') return jsonResponse({ schedules: items, maxSchedules: 10 });
        if (path === '/api/cowork' && method === 'POST') return jsonResponse(CREATED);
        if (path === '/api/cowork/a1' && method === 'GET') return jsonResponse(CREATED);
        if (path === '/api/cowork/w1' && method === 'GET') return jsonResponse(items.find((i) => i.id === 'w1') ?? {}, items.some((i) => i.id === 'w1') ? 200 : 404);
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
        if (path === '/api/cowork/templates') return jsonResponse({ templates: [TEMPLATE] });
        if (path.endsWith('/runs')) return jsonResponse({ runs: [], total: 0 });
        if (path.endsWith('/desk')) return jsonResponse({ desk: null });
        if (path.endsWith('/proposals')) return jsonResponse({ proposals: [] });
        if (path.endsWith('/goal')) return jsonResponse({ goal: null });
        if (path.endsWith('/plan')) return jsonResponse(NO_PLAN);
        return jsonResponse({});
    });
}
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

const pathOf = (c: RecordedCall) => new URL(c.url, 'http://x').pathname;
const posted = (p: string) => calls.find((c) => c.method === 'POST' && pathOf(c) === p);
const ADMIN = { id: 'u1', organizationId: 'o1', orgRole: 'org_admin' };
const MEMBER = { id: 'u1', organizationId: 'o1', orgRole: 'member' };

// Each page is its own chunk (./coworkSheetPanels.ts). Loading them here keeps the first load of a chunk, which is slow
// on a busy runner, out of the one second a test waits for a page to appear.
beforeAll(async () => {
    await Promise.all([
        import('./task/CoworkTaskView'), import('./task/CoworkTaskShared'), import('./assignments/NewAssignment'), import('./panels/CoworkSettingsPanel'),
        import('./panels/CoworkTeamworkPanel'), import('./panels/CoworkTemplatesPanel'), import('./panels/CoworkOrgPanel'),
    ]);
}, 60_000);

// The signed-in person of these tests saw the introduction before, and works with the orb.
beforeEach(() => { localStorage.setItem('cowork.2.view.u1', 'orb'); });

function renderPage(user: object | null = MEMBER, onNavigate = vi.fn(), initialCoworkId: string | null = null) {
    const view = renderWithClient(<EntitlementsProvider><CoworkPage user={user} onNavigate={onNavigate} initialCoworkId={initialCoworkId} /></EntitlementsProvider>);
    /** The router moved (a link, Back, Forward). */
    const goTo = (segment: string | null) => view.rerender(<EntitlementsProvider><CoworkPage user={user} onNavigate={onNavigate} initialCoworkId={segment} /></EntitlementsProvider>);
    return { onNavigate, goTo, user: userEvent.setup() };
}

/** Bee's part of the home: the orb, what she shows, and her input. */
const bee = () => within(screen.getByTestId('cowork-bee'));
const beeInput = () => screen.getByTestId('cowork-brief-input');
/** The header's "Assignments (n)" button opens the panel with the filters, what waits, the list and the examples. */
const openAssignments = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: /^Assignments/ }));
    return within(await screen.findByTestId('cowork-assignments-panel'));
};
const backToCowork = (user: ReturnType<typeof userEvent.setup>) => user.click(within(screen.getByTestId('cowork-page-frame')).getByRole('button', { name: 'Cowork' }));

/** Nothing lies over the page: no dialog, no scrim, no sheet. */
function expectNoOverlay() {
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
    // A page is a child of the Cowork column itself, not a portal next to it.
    expect(screen.getByTestId('cowork-page')).toContainElement(screen.getByTestId('cowork-page-frame'));
}

describe('the introduction', () => {
    it('introduces a new account with sample steps, then remembers its chat-only choice', async () => {
        const user = userEvent.setup();
        const viewer = { id: 'tour-test' };
        localStorage.removeItem('cowork.2.view.tour-test');
        serve();
        vi.useFakeTimers();
        const first = renderWithClient(<CoworkPage user={viewer} />);
        try {
            // The server is asked first whether this person already saw the introduction.
            for (let tick = 0; tick < 20 && !screen.queryByText('Introducing Cowork 2.0'); tick++) await act(() => vi.advanceTimersByTimeAsync(0));
            expect(screen.queryByRole('button', { name: 'Chat only' })).toBeNull();
            const advance = () => { act(() => vi.advanceTimersByTime(30000)); };
            const until = (appears: () => HTMLElement | null) => {
                for (let scene = 0; scene < 35 && !appears(); scene++) advance();
                expect(appears()).toBeInTheDocument();
            };
            until(() => screen.queryByRole('button', { name: /Look back one week/ }));
            expect(screen.getByRole('button', { name: /Look back one week/ }).closest('li')).toHaveAttribute('aria-current', 'step');
            expect(screen.getByRole('button', { name: /Read the meeting notes/ })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /Have it ready for you/ })).toBeInTheDocument();
            until(() => screen.queryByText('Weekly digest', { exact: true }));
            until(() => screen.queryByText('You · Weekly digest'));
            until(() => screen.queryByText('Accepted · Starts after the weekly digest'));
            until(() => screen.queryByRole('button', { name: 'Chat only' }));
            expect(screen.queryByRole('button', { name: 'Skip intro' })).toBeNull();
        } finally { vi.useRealTimers(); }
        await user.click(screen.getByRole('button', { name: 'Chat only' }));
        first.unmount();
        renderWithClient(<CoworkPage user={viewer} />);
        expect(await screen.findByRole('textbox', { name: /Ask Bee/ })).toBeInTheDocument();
        expect(document.querySelector('.cowork-orb')).toBeNull();
    });

    it('lets a new account skip the introduction straight to the view choice', async () => {
        const user = userEvent.setup();
        localStorage.removeItem('cowork.2.view.skip-test');
        serve();
        renderWithClient(<CoworkPage user={{ id: 'skip-test' }} />);
        expect(await screen.findByText('Introducing Cowork 2.0')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Skip intro' }));
        expect(screen.getByRole('button', { name: 'Chat only' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Read aloud' })).toBeNull();
    });

    it('claims the introduction on the server the first time, so it never plays twice', async () => {
        localStorage.removeItem('cowork.2.view.first-test');
        serve();
        renderWithClient(<CoworkPage user={{ id: 'first-test' }} />);
        expect(await screen.findByText('Introducing Cowork 2.0')).toBeInTheDocument();
        const saves = calls.filter((c) => pathOf(c) === '/ai/user-settings' && c.method === 'POST');
        expect(saves.map((c) => c.body)).toEqual([{ coworkView: 'orb' }]);
    });

    it('skips the introduction for a person whose view is stored on the server', async () => {
        localStorage.removeItem('cowork.2.view.known-test');
        calls = stubRecordingFetch(({ url }) => new URL(url, 'http://x').pathname === '/ai/user-settings'
            ? jsonResponse({ coworkView: 'chat' }) : jsonResponse({}));
        renderWithClient(<CoworkPage user={{ id: 'known-test' }} />);
        expect(await screen.findByRole('textbox', { name: /Ask Bee/ })).toBeInTheDocument();
        expect(screen.queryByText('Introducing Cowork 2.0')).toBeNull();
        expect(document.querySelector('.cowork-orb')).toBeNull();
        expect(calls.some((c) => c.method === 'POST' && pathOf(c) === '/ai/user-settings')).toBe(false);
    });

    it('"Default view" in the More menu opens the choice again, and stores what is chosen', async () => {
        serve();
        const { user } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Default view' }));
        expect(await screen.findByRole('heading', { name: 'How would you like to work with me?' })).toBeVisible();
        await user.click(screen.getByRole('button', { name: /^Advanced/ }));
        expect(await screen.findByRole('heading', { level: 1, name: 'Cowork' })).toBeVisible();
        expect(calls.filter((c) => c.method === 'POST' && pathOf(c) === '/ai/user-settings').at(-1)?.body).toEqual({ coworkView: 'advanced' });
        expect(localStorage.getItem('cowork.2.view.u1')).toBe('advanced');
    });
});

describe('Bee on the Cowork home', () => {
    it('opens with the orb and "Ask Bee" on top, the cursor in her input, and the library of assignments under her', async () => {
        serve();
        const { user } = renderPage();
        expect(await screen.findByRole('heading', { level: 1, name: 'Cowork' })).toBeVisible();
        const input = await screen.findByRole('textbox', { name: /Ask Bee/ });
        expect(input).toHaveFocus();
        expect(screen.getByTestId('cowork-bee').querySelector('.cowork-orb')).toBeInTheDocument();
        expect(document.querySelectorAll('.cowork-orb')).toHaveLength(1);
        expect(screen.getAllByRole('textbox')).toHaveLength(1);
        // The page is almost bare: no black "New assignment", no list, no explainer line. The list is one tap away.
        expect(screen.queryByRole('button', { name: 'New assignment' })).toBeNull();
        expect(screen.queryByRole('heading', { name: 'Your assignments' })).toBeNull();
        expect(screen.queryByText(/An assignment is a job you give Bee once/)).toBeNull();
        expect(screen.getByRole('heading', { level: 1, name: 'Cowork' })).toHaveAttribute('title', expect.stringContaining('An assignment is a job you give Bee once'));
        expect(await screen.findByTestId('cowork-status')).toHaveTextContent('1 assignment');
        const links = within(screen.getByTestId('cowork-quiet-links'));
        expect(links.getAllByRole('button').map((b) => b.textContent)).toEqual(['Set it up yourself', 'Examples'])  // Options joins them where there is a model or a step to choose;
        expect(screen.getByRole('button', { name: 'Assignments (1)' })).toBeVisible();
        const panel = await openAssignments(user);
        expect(await panel.findByRole('button', { name: 'Weekly digest' })).toBeVisible();
        expect(panel.getByRole('heading', { name: 'Your assignments' })).toBeVisible();
        expect(panel.getByRole('heading', { name: 'Start from an example' })).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('button', { name: 'Advanced' })).toBeNull();
        expect(screen.queryByText('Assignment instructions')).toBeNull();
        // What waits is listed once, in the library: not a second time under the orb.
        expect(screen.queryByTestId('cowork-tasks-strip')).toBeNull();
        await user.type(input, 'toon mijn taken{Enter}');
        expect(await bee().findByRole('button', { name: /Weekly digest/ })).toBeVisible();
    });

    it.each(['hi', 'Hoi, Bee!'])('greets someone who says %s and accepts their next request', async (greeting) => {
        serve();
        const { user } = renderPage(null);
        const input = await screen.findByRole('textbox', { name: /Ask Bee/ });
        await user.type(input, greeting + '{Enter}');
        expect(screen.getByText('Hi! How can I help?')).toBeVisible();
        expect(calls.some((call) => call.method === 'POST')).toBe(false);
        await user.type(input, 'show my tasks{Enter}');
        expect(await bee().findByRole('button', { name: /Weekly digest/ })).toBeVisible();
    });

    it('carries a question about a named assignment into its conversation once', async () => {
        serve();
        const { user } = renderPage();
        const question = 'Why did Weekly digest stop?';
        await user.type(await screen.findByTestId('cowork-brief-input'), question);
        await user.keyboard('{Enter}');
        expect(await screen.findByText('Your digest is ready.')).toBeVisible();
        const turns = calls.filter((call) => call.url.endsWith('/w1/conversation'));
        expect(turns).toHaveLength(1);
        expect(turns[0].body).toMatchObject({ message: question });
        expect(posted('/api/cowork')).toBeUndefined();
    });

    it('asks once which assignment to share, carrying the instruction into the chosen one', async () => {
        serve({ items: [ITEM, { ...ITEM, id: 'w2', title: 'Morning mail' }], homeIntent: () => jsonResponse({ action: 'task', indices: [] }) });
        const { user } = renderPage();
        await user.type(await screen.findByRole('textbox'), 'Kan Noor meekijken bij een taak?{Enter}');
        const pick = await bee().findByRole('button', { name: /Weekly digest/ });
        expect(bee().getByRole('button', { name: /Morning mail/ })).toBeVisible();
        expect(calls.filter((call) => call.method !== 'GET').map(pathOf)).toEqual(['/api/cowork/home/intent']);
        await user.click(pick);
        expect(await screen.findByText('Your digest is ready.')).toBeVisible();
        expect(calls.filter((call) => pathOf(call).endsWith('/conversation')).map((call) => call.body)).toEqual([
            expect.objectContaining({ message: 'Kan Noor meekijken bij een taak?' }),
        ]);
    });

    it('streams a clarification before the choices arrive', async () => {
        const stream = new TransformStream();
        const writer = stream.writable.getWriter();
        serve({ items: [], homeIntent: () => new Response(stream.readable, { headers: { 'content-type': 'text/event-stream' } }) });
        const { user } = renderPage();
        await user.type(await screen.findByRole('textbox'), 'What can we do together?{Enter}');
        const send = (frame: string) => writer.write(new TextEncoder().encode(frame + '\n\n'));
        await send('event: answer\ndata: "Shall we"');
        expect(await screen.findByText('Shall we')).toBeVisible();
        await send('event: reply\ndata: {"action":"answer","answer":"Shall we pick a task?","responses":["List tasks","Start a new task"]}');
        await writer.close();
        expect(await screen.findByRole('button', { name: 'List tasks' })).toBeVisible();
    });

    it('keeps a clarification in context and treats a suggested answer as a conversation turn', async () => {
        const intent = vi.fn()
            .mockReturnValueOnce(jsonResponse({ action: 'answer', answer: 'Welke informatie zoek je?', responses: ['Mijn resultaten', 'Mijn uitnodigingen'] }))
            .mockReturnValueOnce(jsonResponse({ action: 'attention', indices: [] }));
        serve({ items: [], homeIntent: intent });
        const { user } = renderPage();
        await user.type(await screen.findByRole('textbox'), 'Kun je me helpen met iets?{Enter}');
        await user.click(await screen.findByRole('button', { name: 'Mijn uitnodigingen' }));
        expect(await screen.findByText('Nothing needs you right now.')).toBeVisible();
        expect(intent.mock.calls[1][0]).toMatchObject({ message: 'Mijn uitnodigingen', previous: expect.stringContaining('Welke informatie zoek je?') });
        expect(calls.filter((call) => call.method !== 'GET').every((call) => pathOf(call) === '/api/cowork/home/intent')).toBe(true);
    });

    it('carries a question straight into the named shared assignment as its reader', async () => {
        serve({ shared: true, homeIntent: () => jsonResponse({ action: 'task', indices: [1] }) });
        const { user } = renderPage();
        await user.type(await screen.findByRole('textbox'), 'Wat zegt de planning van Noor?{Enter}');
        expect(await screen.findByText('Noor shared the current planning.')).toBeVisible();
        const turns = calls.filter((call) => pathOf(call).endsWith('/conversation'));
        expect(turns).toHaveLength(1);
        expect(pathOf(turns[0])).toBe('/api/cowork/s1/conversation');
        expect(turns[0].body).toMatchObject({ message: 'Wat zegt de planning van Noor?', view: 'shared' });
    });

    it('opens a named assignment without starting a second model turn', async () => {
        serve({ homeIntent: () => jsonResponse({ action: 'open', indices: [0] }) });
        const { user, onNavigate } = renderPage();
        await user.type(await screen.findByRole('textbox'), 'Breng me naar mijn weekoverzicht{Enter}');
        expect(await screen.findByRole('heading', { level: 1, name: 'Weekly digest' })).toBeVisible();
        expect(onNavigate).toHaveBeenLastCalledWith('cowork/w1');
        expect(calls.some((call) => pathOf(call).endsWith('/conversation'))).toBe(false);
    });

    it('opens Cowork preferences when asked to change one', async () => {
        serve({ homeIntent: () => jsonResponse({ action: 'preferences', section: 'mail' }) });
        const { user, onNavigate } = renderPage();
        await user.type(await screen.findByRole('textbox'), 'Pas mijn dagelijkse mail aan{Enter}');
        expect(await screen.findByRole('heading', { name: 'E-mail' })).toBeVisible();
        expect(screen.getByTestId('cowork-settings-panel')).toBeVisible();
        expect(onNavigate).toHaveBeenLastCalledWith('cowork/preferences');
    });

    it('keeps organisation rules private when a member asks Bee for them', async () => {
        serve({ items: [], homeIntent: () => jsonResponse({ action: 'org', section: 'budget' }) });
        const { user } = renderPage(MEMBER);
        await user.type(await screen.findByRole('textbox'), 'Ik wil het organisatiebudget instellen{Enter}');
        expect(await screen.findByText(/Only administrators of your organisation/)).toBeVisible();
        expect(screen.queryByTestId('cowork-org-panel')).toBeNull();
    });

    it('sets a new assignment up and tests its steps, then opens it', async () => {
        serve({ items: [] });
        const { user, onNavigate } = renderPage();
        await user.type(await screen.findByTestId('cowork-brief-input'), 'Every day at 9, summarise my meetings');
        await user.keyboard('{Enter}');
        await waitFor(() => expect(posted('/api/cowork/a1/plan/make')).toBeDefined());
        await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith('cowork/a1'));
        expect(posted('/api/cowork')?.body).toMatchObject({ setup: { steps: true } });
    });

    it('shows what waits across assignments when Bee is asked from an opened assignment', async () => {
        serve({ taskReply: () => jsonResponse({ action: 'attention', answer: 'Here are your requests.' }) });
        const { user } = renderPage(MEMBER, vi.fn(), 'w1');
        const task = await screen.findByTestId('cowork-task-view');
        await user.type(within(task).getByRole('textbox', { name: 'Ask Bee…' }), 'Which invitations need my approval?{Enter}');
        expect(await screen.findByText('Nothing needs you right now.')).toBeVisible();
        expect(beeInput()).toBeVisible();
        expect(calls.filter((call) => call.method === 'POST').map(pathOf)).toEqual(['/api/cowork/w1/conversation']);
    });

    it('retains a question sent while an assignment opens, and the follow-up being typed', async () => {
        serve();
        const served = globalThis.fetch;
        let release!: () => void;
        const waiting = new Promise<void>((resolve) => { release = resolve; });
        vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
            if (new URL(String(args[0]), 'http://x').pathname === '/api/cowork/w1') await waiting;
            return served(...args);
        });
        const { user } = renderPage(MEMBER, vi.fn(), 'w1');
        await screen.findByText('Opening the assignment…');
        const input = screen.getByRole('textbox', { name: 'Ask Bee…' });
        await user.type(input, 'How did this run go?{Enter}');
        await user.type(input, 'And the follow-up');
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
        release();
        expect(await screen.findByText('Your digest is ready.')).toBeVisible();
        const ready = screen.getByRole('textbox', { name: 'Ask Bee…' });
        expect(ready).toHaveValue('And the follow-up');
        expect(ready).toHaveFocus();
        expect(calls.filter((c) => c.method === 'POST').map(pathOf)).toEqual(['/api/cowork/w1/conversation']);
    });
});

describe('the Cowork library', () => {
    it('opens an assignment as its item page with Bee on Overview, says so in the address, and "Cowork" goes back to the row', async () => {
        serve();
        const { user, onNavigate } = renderPage();
        const row = await (await openAssignments(user)).findByRole('button', { name: 'Weekly digest' });
        await user.click(row);
        expect(onNavigate).toHaveBeenLastCalledWith('cowork/w1');
        expect(await screen.findByRole('tab', { name: 'Overview', selected: true })).toBeVisible();
        const overview = screen.getByRole('tabpanel', { name: 'Overview' });
        expect(overview.querySelector('.cowork-orb')).toBeInTheDocument();
        expect(within(overview).getByRole('textbox', { name: 'Ask Bee…' })).toBeVisible();
        expectNoOverlay();
        // The home stays, out of sight, while the page is open.
        expect(screen.getByTestId('cowork-bee')).not.toBeVisible();
        await backToCowork(user);
        expect(onNavigate).toHaveBeenLastCalledWith('cowork');
        expect(screen.queryByTestId('cowork-page-frame')).toBeNull();
        expect(await screen.findByRole('button', { name: /^Assignments/ })).toBeVisible();
        expect(screen.queryByTestId('cowork-assignments-panel')).toBeNull();
    });

    it('the address decides: a link opens the assignment, the browser’s Back returns to the home, Forward to the assignment', async () => {
        serve();
        const { goTo } = renderPage(MEMBER, vi.fn(), 'w1');
        expect(await screen.findByRole('heading', { level: 1, name: 'Weekly digest' })).toBeInTheDocument();
        expect(screen.queryByTestId('cowork-bee')).toBeNull();
        goTo(null);
        expect(screen.queryByTestId('cowork-page-frame')).toBeNull();
        expect(await screen.findByTestId('cowork-bee')).toBeVisible();
        goTo('w1');
        expect(await screen.findByRole('heading', { level: 1, name: 'Weekly digest' })).toBeInTheDocument();
    });

    it('filters: Paused shows only what is paused, On the rest', async () => {
        serve({ items: [ITEM, PAUSED] });
        const { user } = renderPage();
        const panel = await openAssignments(user);
        await panel.findByText('Invoice check');
        await user.click(panel.getByRole('button', { name: 'Paused' }));
        expect(panel.queryByText('Weekly digest')).toBeNull();
        expect(panel.getByText('Invoice check')).toBeVisible();
        await user.click(panel.getByRole('button', { name: 'On' }));
        expect(panel.getByText('Weekly digest')).toBeVisible();
        expect(panel.queryByText('Invoice check')).toBeNull();
    });

    it('lists what waits under "Waiting for you", approvals included, with one count', async () => {
        serve({ needs: [{ kind: 'review', itemId: 'w1', title: 'Weekly digest', runId: 'run-1', since: null, reason: 'Which week?', plan: null }], approvals: 2 });
        const { user } = renderPage();
        // One quiet status line and a dot on the header's button say something waits; the details are in the panel.
        expect(await screen.findByTestId('cowork-status')).toHaveTextContent('3 waiting for you · 1 assignment');
        expect(screen.getByTestId('cowork-waiting-dot')).toBeInTheDocument();
        await user.click(screen.getByTestId('cowork-status'));
        const panel = within(await screen.findByTestId('cowork-assignments-panel'));
        expect(await panel.findByRole('heading', { name: 'Waiting for you (3)' })).toBeVisible();
        expect(panel.getByText('2 approvals wait for you')).toBeVisible();
    });

    it('the approvals line opens the Approvals page', async () => {
        serve({ approvals: 2 });
        const { user } = renderPage();
        const panel = await openAssignments(user);
        await user.click(await panel.findByRole('button', { name: 'Review: 2 approvals wait for you' }));
        expect(window.location.pathname).toBe('/app/studio/approvals');
    });

    it('shows the pending count on Approvals in the More menu', async () => {
        serve({ approvals: 2 });
        const { user } = renderPage();
        await screen.findByTestId('cowork-status');
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(await screen.findByRole('menuitem', { name: 'Approvals (2)' })).toBeVisible();
    });

    it('with every approval decided, Approvals stays reachable from the More menu', async () => {
        serve({ decided: 3 });
        const { user } = renderPage();
        await screen.findByTestId('cowork-status');
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Approvals' }));
        expect(window.location.pathname).toBe('/app/studio/approvals');
    });

    it('a running assignment says its step, and can be stopped on its row', async () => {
        serve({ items: [RUNNING] });
        const { user } = renderPage();
        const row = (await (await openAssignments(user)).findByText('Inbox sorting')).closest('li') as HTMLElement;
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

    it('keeps what was being written to Bee while a page is open', async () => {
        serve();
        const { user } = renderPage();
        await user.type(await screen.findByTestId('cowork-brief-input'), 'Every day at 9');
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Cowork preferences' }));
        await screen.findByTestId('cowork-settings-panel');
        await backToCowork(user);
        expect(beeInput()).toHaveValue('Every day at 9');
    });

    it('Templates opens as a page; "Use" puts the sentence in Bee’s input, back on the home', async () => {
        serve();
        const { user } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Start from a template' }));
        expect(await screen.findByTestId('cowork-templates-panel')).toBeInTheDocument();
        expectNoOverlay();
        await user.click(await screen.findByRole('button', { name: 'Use “Monday summary”' }));
        expect(screen.queryByTestId('cowork-page-frame')).toBeNull();
        expect(beeInput()).toHaveValue('Every Monday, summarise last week’s meetings');
    });
});

describe('New assignment', () => {
    it('puts the cursor in Bee’s input, and an example fills it in: nothing opens, nothing is created', async () => {
        serve();
        const { user, onNavigate } = renderPage();
        await screen.findByTestId('cowork-status');
        const input = beeInput();
        input.blur();
        await user.click(screen.getByRole('button', { name: 'Examples' }));
        await user.click(await screen.findByRole('button', { name: 'Summarise last week’s meetings' }));
        expect(input).toHaveValue('Every Monday at 09:00, summarise last week’s meetings with the decisions and action items, and send it to me.');
        expect(input).toHaveFocus();
        expect(onNavigate).not.toHaveBeenCalled();
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('"Set it up yourself" is under Bee’s input and in the More menu', async () => {
        serve();
        const { user, onNavigate } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'More' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Set it up yourself' }));
        expect(onNavigate).toHaveBeenLastCalledWith('cowork/new');
        expect(await screen.findByLabelText('What should Bee do for you?')).toBeVisible();
        expect(bee().getByRole('button', { name: 'Set it up yourself', hidden: true })).toBeInTheDocument();
        expect(screen.getByTestId('cowork-set-up-yourself')).toBeInTheDocument();
    });

    it('"Set it up yourself" takes three steps from the sentence, shows the test result, and only then turns it on', async () => {
        serve();
        const { user, onNavigate } = renderPage();
        await user.click(await bee().findByRole('button', { name: 'Set it up yourself' }));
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

    it('a sentence handed over from chat opens "Set it up yourself" at the review, already read', async () => {
        serve();
        sessionStorage.setItem('beeflow.cowork.handedBrief', JSON.stringify({ brief: SENTENCE, weekday: null }));
        renderPage(MEMBER, vi.fn(), 'new');
        expect(await screen.findByTestId('assignment-review')).toBeVisible();
        expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Review');
    });
});

describe('the Cowork page is crisp', () => {
    it('nothing that holds text carries a transform, a filter or a backdrop filter at rest: the home, and a page', async () => {
        serve();
        const { user } = renderPage(ADMIN);
        await screen.findByTestId('cowork-status');
        expect(softClasses(screen.getByTestId('cowork-page'))).toEqual([]);
        for (const [opener, shows] of [['Cowork preferences', 'cowork-settings-panel'], ['Admin rules', 'cowork-org-panel'], ['Start from a template', 'cowork-templates-panel'], ['Teamwork', 'cowork-teamwork-panel']] as const) {
            await user.click(screen.getByRole('button', { name: 'More' }));
            await user.click(await screen.findByRole('menuitem', { name: opener }));
            await within(screen.getByTestId('cowork-page-frame')).findByTestId(shows);
            expect(softClasses(screen.getByTestId('cowork-page'))).toEqual([]);
            await backToCowork(user);
        }
    });

    it('the check sees a soft class, and lets the ones that are not at rest through', () => {
        const box = document.createElement('div');
        box.innerHTML = '<p class="translate-y-0 hover:scale-105">a</p><p class="backdrop-blur-sm">b</p><span class="animate-spin"></span><p class="after:translate-x-1 motion-safe:animate-spin">c</p><p class="cowork-enter">d</p>';
        expect(softClasses(box)).toEqual(['p.translate-y-0', 'p.backdrop-blur-sm', 'p.motion-safe:animate-spin']);
    });
});
