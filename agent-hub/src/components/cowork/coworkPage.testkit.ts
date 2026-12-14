// Shared fixtures for the Cowork page. Only the network boundary is stubbed.
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import type { CoworkItem } from '@/api/cowork.types';

export const ITEM: CoworkItem = {
    id: 'w1', title: 'Weekly digest', prompt: 'Summarise the week', isActive: true, repeatInterval: 'weekly', daysOfWeek: ['mon'], timeOfDay: '09:00',
    nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), lastStatus: 'success', lastRunAt: new Date().toISOString(), runCount: 3,
};
export const PAUSED: CoworkItem = { ...ITEM, id: 'p1', title: 'Invoice check', isActive: false };
export const RUNNING: CoworkItem = { ...ITEM, id: 'r1', title: 'Inbox sorting', lastStatus: 'running', currentRunStartedAt: new Date().toISOString(), planId: 'plan-1' };
export const NO_PLAN = { automationId: null, draft: null, approved: null, widens: [], upToDate: true };
export const TESTED = {
    automationId: 'auto-1', approved: null, widens: [], upToDate: false,
    draft: { view: { steps: [], runOrder: [] }, permissions: {}, findings: [], fingerprint: 'fp-1', recipients: { s3: 'owner' } },
    tried: { status: 'passed', current: true, required: true, blocksApproval: false, summary: { reads: [{ title: 'Meetings', items: 4 }], ai: 1, held: 1 }, problems: [], rounds: 1 },
    triedResult: { stepId: 's3', title: 'Your week', text: 'Four meetings, two decisions.' },
};
/** The making of the steps as the server's job has it while it goes on, and once it is over. */
export const JOB = { id: 'j1', kind: 'make', status: 'running', phase: 'thinking', steps: [], step: null, startedAt: new Date().toISOString() };
export const DONE = { ...TESTED, job: { ...JOB, status: 'done', phase: null } };
const TEMPLATE = { id: 't1', title: 'Monday summary', brief: 'Every Monday, summarise last week’s meetings', repeatInterval: 'weekly', hasPlan: false, createdAt: null, mine: false };
export const SENTENCE = 'Every Monday at 09:00, summarise last week’s meetings and send it to me.';
// A new assignment that waits for its steps (server usecases/coworkSetup.mts): Bee then sets them up and tests them.
export const CREATED = { ...ITEM, id: 'a1', title: 'Summarise last week’s meetings', runCount: 0, lastRunAt: null, lastStatus: null, setup: { steps: 'wanted', cause: null, since: null, sendsTo: null, askFirst: null, canUndo: false } };

export let calls: RecordedCall[];
interface Serve {
    items?: CoworkItem[]; needs?: unknown[]; approvals?: number; decided?: number; shared?: boolean;
    /** What Bee makes of a sentence on the home (POST /api/cowork/home/intent). */
    homeIntent?: (body: unknown) => Response;
    /** What Bee answers about the opened assignment. */
    taskReply?: () => Response;
    /** The plan of the assignment that is made (GET …/a1/plan), as it is then. */
    planOf?: () => object;
    /** What creating answers instead. */
    createReply?: () => Response;
}
function conversation(path: string, { shared, taskReply }: Serve) {
    if (path === '/api/cowork/shared') return jsonResponse({ items: shared ? [{ ...ITEM, id: 's1', title: 'Planning', ownerName: 'Noor', role: 'viewer' }] : [] });
    if (shared && path === '/api/cowork/shared/s1') return jsonResponse({ item: { ...ITEM, id: 's1', title: 'Planning' }, runs: [], role: 'viewer' });
    if (shared && path === '/api/cowork/s1/conversation') return jsonResponse({ action: 'answer', answer: 'Noor shared the current planning.' });
    if (path === '/api/cowork/w1/conversation') return taskReply?.() ?? jsonResponse({ action: 'answer', answer: 'Your digest is ready.', instruction: '' });
}

function setup(path: string, method: string, { planOf, items = [ITEM] }: Serve) {
    if (path === '/api/cowork/a1' && method === 'GET') return jsonResponse(CREATED);
    if (path === '/api/cowork/a1' && method === 'DELETE') return jsonResponse({ success: true });
    if (path === '/api/cowork/w1' && method === 'GET') {
        const found = items.find(i => i.id === 'w1');
        return found ? jsonResponse(found) : jsonResponse({}, 404);
    }
    if (path === '/api/cowork/compose') {
        return jsonResponse({ title: 'Summarise last week’s meetings', prompt: 'Summarise last week’s meetings and send the summary to me.', repeatInterval: 'weekly',
            daysOfWeek: ['mon'], timeOfDay: '09:00', delivery: { quote: 'send it to me', to: ['me'] } });
    }
    if (path === '/api/cowork/a1/plan/make') return jsonResponse({ job: JOB });
    if (path === '/api/cowork/a1/plan' && method === 'GET') return jsonResponse(planOf ? planOf() : TESTED);
    if (path === '/api/cowork/a1/plan/approve') return jsonResponse({ ...TESTED, upToDate: true });
}

function activity(path: string) {
    if (path === '/api/cowork/home') return jsonResponse({ how: {}, today: [], cost: null });
    if (path === '/api/cowork/templates') return jsonResponse({ templates: [TEMPLATE] });
    if (path === '/api/cowork/r1/runs') return jsonResponse({ runs: [{ id: 'run-9', status: 'running', startedAt: new Date().toISOString() }], total: 1 });
    if (path === '/api/cowork/r1/runs/run-9/trace') {
        return jsonResponse({ runId: 'run-9', planVersion: 1, recorded: true, done: false, durationMs: null,
            steps: ['passed', 'running', 'pending', 'pending'].map((status, i) => ({ id: `s${i}`, title: `Step ${i}`, kind: 'action', effect: 'reads', status, depth: 0, durationMs: null, held: false, error: null, preview: null })) });
    }
    if (path === '/api/cowork/r1/stop') return jsonResponse({ stopped: true });
    if (path.endsWith('/runs')) return jsonResponse({ runs: [], total: 0 });
    if (path.endsWith('/desk')) return jsonResponse({ desk: null });
    if (path.endsWith('/proposals')) return jsonResponse({ proposals: [] });
    if (path.endsWith('/goal')) return jsonResponse({ goal: null });
    if (path.endsWith('/plan')) return jsonResponse(NO_PLAN);
    return jsonResponse({});
}

export function serve(options: Serve = {}) {
    const { items = [ITEM], needs = [], approvals = 0, decided = 0, homeIntent, createReply } = options;
    calls = stubRecordingFetch(({ url, method, body }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path.endsWith('/my-entitlements')) return jsonResponse({ tier: 'full', effective: { core: ['automations'] } });
        if (path === '/api/cowork/home/intent' && homeIntent) return homeIntent(body);
        if (path === '/api/cowork' && method === 'GET') return jsonResponse({ schedules: items, maxSchedules: 10 });
        if (path === '/api/cowork' && method === 'POST') return createReply?.() ?? jsonResponse(CREATED);
        if (path === '/api/cowork/needs-you') return jsonResponse({ needs });
        if (path === '/api/automation/approvals/facets') return jsonResponse({ facets: { status: { pending: approvals, approved: decided } } });
        return conversation(path, options) ?? setup(path, method, options) ?? activity(path);
    });
}
export const pathOf = (c: RecordedCall) => new URL(c.url, 'http://x').pathname;
export const posted = (p: string) => calls.find((c) => c.method === 'POST' && pathOf(c) === p);
