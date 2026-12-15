// The world the tests of an opened task share (./CoworkTaskView.test.tsx, ./CoworkTaskSettings.test.tsx): one task,
// "Weekly digest" with approved fixed steps, served over a recording fetch (no module is mocked), and the page opened
// on it. A test replaces only the part of the world it is about.
import type { ReactNode } from 'react';
import { screen } from '@testing-library/react';
import { createPendingBeeDraft, PendingBeeDraft } from '../usePendingBeeDraft';
import { vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import CoworkTaskView from './CoworkTaskView';
import CoworkTaskShared from './CoworkTaskShared';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { AuthedUser } from '@/AuthedApp.types';
import EntitlementsContext, { useEntitlements } from '../../licensing/EntitlementsContext';
import { DisplayMode, type CoworkMode } from '../coworkDisplayMode';
import type { CoworkSheetPanel, CoworkSheetPanelProps } from '../coworkSheetPanels';

export const ITEM = {
    id: 'w1', title: 'Weekly digest', prompt: 'Sum up the week.', isActive: true, repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00',
    nextRunAt: '2099-11-30T08:00:00.000Z', lastRunAt: '2026-11-23T08:00:00.000Z', lastStatus: 'success', runCount: 3, agentId: null, enabledApps: ['outlook'],
};

const step = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, type: 'integration_action', kind: 'fixed', title, effect: 'reads', app: 'outlook', tool: 'x', readsOutsideText: false, depth: 0, ...over });
const FINGERPRINT = 'f'.repeat(64);
const PERMISSIONS = { v: 1, grants: [{ app: 'outlook', effect: 'reads', tools: ['x'] }], sends: 'owner', ai: true, outsideText: false };

/** Approved fixed steps: read the mail, keep this week (in between), write the digest, tell the owner. */
const PLAN = {
    automationId: 'a1',
    draft: {
        view: {
            trigger: 'schedule', makeUp: { fixed: 2, ai: 1, ask: 0, deliver: 1 },
            steps: [step('sum', 'Write the digest', { kind: 'ai', app: null }), step('read', 'Read the mail'), step('trim', 'Keep this week', { type: 'filter', helper: true, app: null }), step('tell', 'Tell me', { kind: 'deliver', effect: 'sends', app: null })],
            runOrder: ['read', 'trim', 'sum', 'tell'],
        },
        permissions: PERMISSIONS, findings: [], fingerprint: FINGERPRINT, recipients: { tell: 'owner' },
    },
    approved: { version: 2, fingerprint: FINGERPRINT, approvedAt: null, permissions: PERMISSIONS },
    widens: [], upToDate: true,
};

/** The same steps before their first approval, tested, with what the test produced. */
export const PLAN_WAITING = {
    ...PLAN, approved: null, upToDate: false,
    tried: { status: 'passed', current: true, required: true, blocksApproval: false, summary: null, problems: [], rounds: 1 },
    triedResult: { stepId: 'tell', title: 'Weekly digest', text: 'Three invoices are overdue.\nTwo meetings moved.' },
};

/** The same approved steps, when they also send to somebody else: what they do is asked about first. */
export const PLAN_TO_OTHERS = { ...PLAN, approved: { ...PLAN.approved, permissions: { ...PERMISSIONS, sends: 'others' } } };

/** The task as the AI does it each time: no steps of its own. */
export const NO_PLAN = { automationId: null, draft: null, approved: null, widens: [], upToDate: false };

export const RUN = { id: 'r1', status: 'success', startedAt: '2026-11-23T08:00:00.000Z', result: '3 invoices are overdue.', producedOutput: true };

/** "Check the steps" waits for the owner. */
export const NEEDS_APPROVAL = { kind: 'plan', itemId: 'w1', title: 'Weekly digest', runId: null, since: null, reason: null, plan: 'first', tried: 'passed' };

const LEVEL = (level: string, open = true) => ({ level, open, asksBefore: [] });
export const INDEPENDENCE = {
    chosen: null, level: 'asks_before_sending', asksAvailable: true, ceiling: 'on_its_own', letThrough: 12, needed: 10,
    options: [LEVEL('asks_everything'), LEVEL('asks_before_sending'), LEVEL('on_its_own')],
};

export interface World {
    mailProviders?: () => string[] | null;
    change?: () => { success: boolean };
    item?: unknown;
    plan?: unknown;
    runs?: unknown[];
    needs?: unknown[];
    testProgress?: () => unknown;
    madePlan?: unknown;
    /** The answer to "make the steps". */
    makes?: () => unknown;
    approvePlan?: () => unknown;
    proposals?: unknown[];
    /** The answer to the yes or no to a change. */
    decide?: () => Response;
    conversation?: (body: unknown) => unknown;
    shared?: unknown;
    independence?: unknown;
    audit?: unknown[];
    colleagues?: unknown[];
    /** The organisation has automations (fixed steps can be chosen). */
    automations?: boolean;
    failRuns?: (offset: number) => boolean;
    failItem?: () => boolean;
    failPlan?: () => boolean;
    /** The steps are read only once this is settled. */
    planWaits?: Promise<void>;
    /** How the steps of its run went. */
    trace?: unknown;
    failTrace?: () => boolean;
    startRun?: () => { success: boolean } | Promise<{ success: boolean }>;
    stopRun?: () => { stopped: boolean; what?: string };
    /** Open it again in the same visit: what was typed and said before is still there. */
    sameVisit?: boolean;
    /** The signed-in person, as the shell provides it (none: no session in context). */
    sessionUser?: object;
}

/** What the world answers to a read of one task's own data, by the path after its id. */
function taskRead(world: World): Record<string, unknown> {
    return {
        '': world.item ?? ITEM,
        get '/plan'() { return world.plan ?? PLAN; },
        '/runs': { runs: world.runs ?? [RUN], total: (world.runs ?? [RUN]).length },
        '/proposals': { proposals: world.proposals ?? [] },
        '/start': { kind: (world.item as { triggerKind?: string } | undefined)?.triggerKind ?? 'schedule', after: null, datatableId: null, inFolder: null, hasAddress: false },
        '/goal': { goal: null },
        '/plan/independence': world.independence ?? INDEPENDENCE,
        '/plan/trust': { entries: [], needed: 5, ceilingAllows: true },
        '/audit': { entries: world.audit ?? [] },
        '/hand-over/colleagues': { colleagues: world.colleagues ?? [] },
        '/shares': { shares: [] },
        '/runs/r1/trace': world.trace ?? {},
        '/receipts': { verdict: { ok: true, count: 0, problem: null, unsigned: 0 }, missingRuns: 0, keyId: null, receipts: [] },
    };
}

const TASK = '/api/cowork/w1';
const pathOf = (url: string): string => new URL(url, 'http://x').pathname;

/** What the world answers to a read beside the task itself. */
function otherRead(world: World): Record<string, unknown> {
    return {
        '/api/cowork/needs-you': { needs: world.needs ?? [] },
        '/api/cowork/desks': { desks: [] },
        '/api/cowork/shared/w1': world.shared ?? {},
        '/api/cowork/shared': { items: [{ id: 'w1', ownerName: 'Sam Peters', title: 'Stock check', role: 'viewer' }] },
    };
}

function testResponse(world: World, path: string, method: string, body: unknown) {
    if (method === 'POST') return writeResponse(world, path, body);
    if (path.endsWith('/trace') && world.failTrace?.()) return jsonResponse({}, 503);
    if (world.testProgress && path === TASK + '/plan/try/try-1') return jsonResponse(world.testProgress());
    return null;
}

function writeResponse(world: World, path: string, body: unknown) {
    if (path === TASK + '/conversation' && world.conversation) {
        const reply = world.conversation(body);
        return reply instanceof Response ? reply : jsonResponse(reply);
    }
    if (path.startsWith(TASK + '/proposals/') && world.decide) return world.decide();
    if (path.startsWith(TASK + '/plan/')) return planWriteResponse(world, path);
    if (path === TASK + '/run-now') return Promise.resolve(world.startRun?.() ?? { success: true }).then(answer => jsonResponse(answer));
    if (path === TASK + '/stop') return jsonResponse(world.stopRun?.() ?? { stopped: true });
    return null;
}

export const MADE_JOB = { id: 'job-1', kind: 'make', status: 'running', phase: 'thinking', round: 0, steps: [], step: null, tryId: null, startedAt: '2026-11-24T09:00:00.000Z', finishedAt: null, errorCode: null, error: null, summary: '', stale: false };

function planWriteResponse(world: World, path: string) {
    if (path === TASK + '/plan/make' && world.madePlan) {
        // The making is a job: it is over by the next read of the plan.
        world.plan = { ...world.madePlan, job: { ...MADE_JOB, status: 'done', phase: null } };
        return jsonResponse({ job: MADE_JOB });
    }
    if (path === TASK + '/plan/make' && world.makes) return jsonResponse(world.makes());
    if (path === TASK + '/plan/approve' && world.approvePlan) return jsonResponse(world.approvePlan());
    if (path === TASK + '/plan/try' && world.testProgress) return jsonResponse({ tryId: 'try-1', fingerprint: FINGERPRINT });
    return null;
}

function runPage(world: World, url: string) {
    const query = new URL(url, 'http://x').searchParams;
    const offset = Number(query.get('offset') ?? '0');
    if (world.failRuns?.(offset)) return jsonResponse({ error: 'Offline' }, 503);
    const runs = world.runs ?? [RUN];
    return jsonResponse({runs: runs.slice(offset, offset + Number(query.get('limit') ?? '25')), total: runs.length});
}

function readResponse(world: World, path: string, url: string, reads: ReturnType<typeof taskRead>, others: Record<string, unknown>) {
    if (path === '/api/cowork/mail-providers') {
        const providers = world.mailProviders ? world.mailProviders() : ['msgraph'];
        return providers ? jsonResponse({ providers }) : jsonResponse({ error: 'Offline' }, 503);
    }
    if (path === TASK + '/plan' && world.failPlan?.()) return jsonResponse({ error: 'Not allowed' }, 403);
    if (path === TASK && world.failItem?.()) return jsonResponse({ error: 'Offline' }, 503);
    if (path === TASK + '/runs') return runPage(world, url);
    if (path === TASK && world.item === null) return jsonResponse({ error: 'Forbidden' }, 403);
    if (path.startsWith(TASK) && path.slice(TASK.length) in reads) return jsonResponse(reads[path.slice(TASK.length)]);
    return appResponse(path, others);
}

function appResponse(path: string, others: Record<string, unknown>) {
    // The owner has Microsoft 365 connected: Outlook, OneDrive and the like are theirs to switch on.
    if (path.includes('/ai/config/tiers-for-user')) return jsonResponse({ auto: {}, fast: { label: 'Fast', modelId: 'mail-model' } });
    if (path.endsWith('/agents/tool-catalog')) return jsonResponse({ apps: ['outlook', 'onedrive'].map(id => ({ id, available: true })) });
    if (path.endsWith('/policy/mine')) return jsonResponse({ unattendedApps: null, readOnly: false });
    if (path.endsWith('/ai/user-settings')) return jsonResponse({ isMicrosoftUser: true });
    return jsonResponse(others[path] ?? {});
}

/** Serve the world; answers with the calls made so far and a way to find one. */
function serveTask(world: World = {}) {
    const reads = taskRead(world);
    const others = otherRead(world);
    const calls = stubRecordingFetch(({ url, method, body }) => {
        const path = pathOf(url);
        const testReply = testResponse(world, path, method, body);
        if (testReply) return testReply;
        if (method === 'GET' && path === `${TASK}/plan` && world.planWaits) return world.planWaits.then(() => readResponse(world, path, url, reads, others));
        if (method === 'PUT' && path === `${TASK}/plan/independence`) return jsonResponse({ ...INDEPENDENCE, chosen: (body as { level?: string }).level });
        if (method === 'PUT' && path === TASK) return jsonResponse(world.change?.() ?? { success: true });
        if (method !== 'GET') return jsonResponse(method === 'DELETE' ? { success: true } : {});
        return readResponse(world, path, url, reads, others);
    });
    const sent = (method: string, path: string): RecordedCall | undefined => calls.find((c) => c.method === method && pathOf(c.url) === path);
    const all = (method: string, path: string): RecordedCall[] => calls.filter((c) => c.method === method && pathOf(c.url) === path);
    return { calls, sent, all };
}

/** An organisation with automations: a task may get fixed steps. */
function WithAutomations({ children }: { children: ReactNode }) {
    const entitlements = useEntitlements();
    return <EntitlementsContext.Provider value={{ ...entitlements, loading: false, can: (id) => id === 'automations' }}>{children}</EntitlementsContext.Provider>;
}

/** Open the task's page on the world: with Bee on its Overview, or (`advanced`) as its plain tabs. */
function openTaskAs(mode: CoworkMode, world: World = {}, panel: CoworkSheetPanel = { kind: 'task', id: 'w1' }) {
    if (!world.sameVisit) sessionStorage.clear();
    const served = serveTask(world);
    const close = vi.fn();
    const open = vi.fn();
    const fillComposer = vi.fn();
    const props: CoworkSheetPanelProps = { panel, user: null, close, open, fillComposer };
    const view = panel.kind === 'shared' ? <CoworkTaskShared {...props} /> : <CoworkTaskView {...props} />;
    const page = world.sessionUser ? <SessionProvider user={world.sessionUser as AuthedUser}>{view}</SessionProvider> : view;
    const draft = createPendingBeeDraft();
    const { unmount } = renderWithClient(<DisplayMode.Provider value={mode}>
        <PendingBeeDraft.Provider value={draft}>{world.automations ? <WithAutomations>{page}</WithAutomations> : page}</PendingBeeDraft.Provider>
    </DisplayMode.Provider>);
    return { ...served, leave: unmount, close, open, fillComposer, user: userEvent.setup() };
}

/** Open the task's page on the world, as most people see it: Bee on Overview. */
export function openTask(world?: World, panel?: CoworkSheetPanel) {
    return openTaskAs('orb', world, panel);
}

/** Open the task's page as someone who chose the advanced view: the plain tabs, with the overview first. */
export async function openAdvancedTask(...args: Parameters<typeof openTask>) {
    const world = openTaskAs('advanced', ...args);
    await screen.findByRole('tab', { name: 'Overview' });
    return world;
}

/** Wait for the task context before sending a question about it. Loading has its own working home composer. */
export async function readyTaskInput() {
    await screen.findByTestId('cowork-task-header');
    return screen.getByRole('textbox', {name: 'Ask Bee…'});
}
