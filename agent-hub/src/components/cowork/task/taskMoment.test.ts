// What an assignment is at (./taskMoment.ts), as a table: for every moment one line, one next step, and the status word
// that goes with them (../coworkTaskStatus.ts), all from what the server says.
import { describe, expect, it } from 'vitest';
import type { CoworkItem, CoworkRun } from '@/api/cowork.types';
import type { PlanJob, PlanState, PlanTryState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { NeedCardData } from '../coworkNeedsModel';
import { taskStatus, type TaskStatus, type TaskWork } from '../coworkTaskStatus';
import { taskMoment, type MomentFacts, type MomentKind } from './taskMoment';

const t = ((_key: string, fallback?: string, vars?: Record<string, unknown>) =>
    (fallback ?? _key).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''))) as TranslateFn;

const item = (over: Partial<CoworkItem> = {}): CoworkItem => ({
    id: 'w1', title: 'Weekly', prompt: 'Sum up the week.', isActive: true, repeatInterval: 'weekly', timeOfDay: '09:00', nextRunAt: '2099-11-30T08:00:00.000Z',
    lastStatus: 'success', lastRunAt: '2026-11-23T08:00:00.000Z', runCount: 3, ...over,
});
const once = (over: Partial<CoworkItem> = {}) => item({ repeatInterval: null, nextRunAt: null, isActive: false, inactiveReason: 'ended', ...over });
const fresh = { lastStatus: null, lastRunAt: null, runCount: 0 };
const run = (over: Partial<CoworkRun> = {}): CoworkRun => ({ id: 'r1', status: 'success', startedAt: '2026-11-23T08:00:00.000Z', result: '- [ ] **Read** [the list](https://x.example)', producedOutput: true, ...over } as CoworkRun);
const approved = { automationId: 'a1', upToDate: true, approved: { version: 1, fingerprint: 'f', approvedAt: '2026-11-20T08:00:00.000Z', permissions: {} }, draft: { fingerprint: 'f', findings: [], view: { steps: [] } }, widens: [] } as unknown as PlanState;
const first = { ...approved, upToDate: false, approved: null } as PlanState;
const tested = (status: 'passed' | 'failed' | 'running' | 'untried', over: Partial<PlanState> = {}): PlanState => ({
    ...first, tried: { status, current: true, required: true, blocksApproval: status !== 'passed', summary: null, problems: ["'read' failed (TypeError)."], rounds: 1 },
    ...(status === 'passed' ? { triedResult: { stepId: 'send', title: null, text: 'Three mails.' } } : {}), ...over,
});
const job = (over: Partial<PlanJob>): PlanJob => ({ id: 'j1', kind: 'make', status: 'failed', phase: null, round: 1, steps: [], step: null, tryId: null, startedAt: '2026-11-24T08:00:00.000Z', finishedAt: '2026-11-24T08:01:00.000Z', errorCode: null, error: 'No plan came out of it.', summary: null, stale: false, ...over });
const need = (over: Partial<NeedCardData>): NeedCardData => ({ key: 'k', kind: 'check', itemId: 'w1', title: 'Weekly', ...over });
const failed = run({ status: 'error', result: '', plain: 'The mailbox needs another sign-in.' });
const due = item({ ...fresh, repeatInterval: null, nextRunAt: '2026-11-23T08:00:00.000Z' });
const waits = run({ status: 'waiting', result: 'This run is waiting for a decision. It continues when you have decided, under Approvals.' });
const tryState = (over: Partial<PlanTryState> = {}): PlanTryState => ({ tryId: 'x', status: 'success', done: true, summary: null, error: null, durationMs: 1, steps: [], ...over });

const facts = (over: Partial<MomentFacts> = {}): MomentFacts => ({ item: item(), plan: approved, latest: run(), t, ...over });
/** The status word of the same facts, as the page works it out. */
const statusOf = ({ item: it, plan, needs = [], live }: MomentFacts): TaskStatus => taskStatus(live === 'running' ? { ...it, running: true } : it, needs, {
    work: live && live !== 'running' && live !== 'starting' ? live satisfies TaskWork : null, waits: (!!plan?.draft && !plan.upToDate && !plan.approved) || (!!plan?.draft && plan.stale === true),
});

type Row = [name: string, over: Partial<MomentFacts>, kind: MomentKind, status: TaskStatus, message: RegExp, next: string | null];

const ROWS: Row[] = [
    ['the steps are being made', { plan: first, live: 'making' }, 'making', 'making', /making the steps/, 'Stop'],
    ['a change is worked out', { live: 'changing' }, 'changing', 'changing', /testing your change/, 'Stop'],
    ['a test runs, whoever started it', { plan: tested('running'), needs: [need({ testing: true })], live: 'testing' }, 'testing', 'testing', /testing the steps once/, 'Stop'],
    ['a run is on the go, over a card of the run before', { live: 'running', needs: [need({ kind: 'fix', problem: 'failed' })] }, 'running', 'running', /Working on it/, 'Stop'],
    ['its one start is due and no run of it has begun', { item: due, latest: null, live: 'starting' }, 'starting', 'starting', /starts in a moment/, null],
    ['Stop was pressed and it has not ended yet', { live: 'stopping' }, 'stopping', 'stopping', /stopping it/, null],
    ['the steps cannot be read', { plan: undefined, planFailed: true }, 'unknown', 'scheduled', /could not load the steps/, 'Try again'],
    ['a change waits for a yes', { change: true, needs: [need({ kind: 'change' })] }, 'change_ready', 'needs', /Your change is ready/, 'Look at the change'],
    ['Bee was told something that is not saved', { plan: tested('passed'), pending: 'test', needs: [need({})] }, 'pending', 'needs', /not in the steps yet/, 'Save and test'],
    ['the same for an assignment without steps', { plan: undefined, pending: 'save' }, 'pending', 'scheduled', /not saved yet/, 'Save'],
    ['an app needs its sign-in', { needs: [need({ kind: 'sign_in' })] }, 'sign_in', 'failed', /sign-in/, 'Sign in again'],
    ['a sign-in is fine again', { needs: [need({ kind: 'sign_in', connection: { canResume: true, providers: [] } })] }, 'sign_in', 'paused', /without signing in again/, 'Resume'],
    ['a message waits', { needs: [need({ kind: 'send' })] }, 'send', 'needs', /A message waits for you/, 'Look at the message'],
    ['a message waits for somebody else', { needs: [need({ kind: 'send', decidedBy: 'Noor' })] }, 'send', 'needs', /waits for Noor/, null],
    ['the agent asks something', { needs: [need({ kind: 'review', reason: 'Is this right?' })] }, 'review', 'needs', /Is this right/, 'Look and answer'],
    ['the set-up did not work', { plan: undefined, item: item({ ...fresh, setup: { steps: 'failed', cause: 'unclear' } as CoworkItem['setup'] }), needs: [need({ kind: 'setup', cause: 'unclear' })], latest: null }, 'setup', 'needs', /could not make the steps yet\. .*step by step/, 'Try again'],
    ['the set-up was stopped by its owner', { plan: undefined, item: item(fresh), needs: [need({ kind: 'setup', cause: 'stopped' })], latest: null }, 'setup', 'needs', /^You stopped me before the steps were ready\.$/, 'Make the steps'],
    ['its steps were never begun', { plan: { ...first, automationId: null, draft: null }, item: item({ ...fresh, setup: { steps: 'wanted' } as CoworkItem['setup'] }), latest: null }, 'not_made', 'needs', /not made yet/, 'Make the steps'],
    ['making the steps again failed', { plan: { ...tested('passed'), stale: true, job: job({}) }, needs: [need({ stale: true })] }, 'make_failed', 'needs', /No plan came out/, 'Make the steps again'],
    ['the steps are older than the instructions', { plan: { ...tested('passed'), stale: true }, needs: [need({ stale: true })] }, 'stale', 'needs', /not in these steps yet/, 'Make the steps again'],
    ['the same for approved steps', { plan: { ...approved, stale: true } }, 'stale', 'needs', /not in these steps yet/, 'Make the steps again'],
    ['a test failed', { plan: tested('failed'), needs: [need({ kind: 'fix', problem: 'tried_failed' })] }, 'test_failed', 'failed', /^The test stopped at a step\. Nothing was changed or sent\.$/, 'See what went wrong'],
    ['the order of the steps is wrong', { plan: tested('failed'), needs: [need({ kind: 'fix', problem: 'wiring' })] }, 'fix', 'failed', /wrong order/, 'Fix it for me'],
    ['an app is no longer allowed', { needs: [need({ kind: 'fix', problem: 'permission', words: { step: null, source: null, app: 'Outlook' } })] }, 'fix', 'failed', /Outlook is no longer allowed/, 'Apps and model'],
    ['the last run failed', { latest: failed, item: item({ lastStatus: 'error' }), needs: [need({ kind: 'fix', problem: 'step', runId: 'r1' })] }, 'fix', 'failed', /needs another sign-in/, 'Run it again'],
    ['one only an event starts failed', { latest: failed, item: item({ lastStatus: 'error', triggerKind: 'app_event' }), needs: [need({ kind: 'fix', problem: 'step', runId: 'r1', canRun: false })] }, 'fix', 'failed', /needs another sign-in/, 'See what happened'],
    ['a run was cut off', { latest: run({ id: 'r2', status: 'error', result: '' }), item: item({ lastStatus: 'error' }), needs: [need({ kind: 'fix', problem: 'failed', code: 'interrupted', runId: 'r1' })] }, 'fix', 'failed', /cut off/, 'Run it again'],
    ['a run stopped for a decision, with its card', { latest: waits, item: item({ lastStatus: 'waiting' }), needs: [need({ kind: 'send', runId: 'r1' })] }, 'send', 'needs', /A message waits for you/, 'Look at the message'],
    ['the same before its card is read', { latest: waits, item: item({ lastStatus: 'waiting' }) }, 'waits', 'needs', /^Waits for your decision\.$/, 'See what happened'],
    ['a run was ended with Don’t send', { latest: run({ status: 'stopped', result: '', plain: 'You chose not to send it, so the run ended there.', outcome: { kind: 'rejected', stepId: null, sourceStepId: null } }), item: once({ lastStatus: 'stopped' }) }, 'stopped', 'stopped', /^You chose not to send it/, 'Run it again'],
    ['Bee worked out a fix', { needs: [need({ kind: 'repair' })] }, 'repair', 'failed', /worked out a fix/, 'Look at the fix'],
    ['it has to be tested once', { plan: tested('untried'), item: item(fresh), latest: null, needs: [need({ kind: 'first_test' })] }, 'first_test', 'needs', /Test it once/, 'Test it once'],
    ['the same before its card is read', { plan: tested('untried'), item: item(fresh), latest: null }, 'first_test', 'needs', /Test it once/, 'Test it once'],
    ['tested steps wait for a yes', { plan: tested('passed'), item: item(fresh), latest: null, needs: [need({})] }, 'approve', 'needs', /ready and tested/, 'Review and approve'],
    ['the same before its card is read', { plan: tested('passed'), item: item(fresh), latest: null }, 'approve', 'needs', /ready and tested/, 'Review and approve'],
    ['steps that may do more wait for a yes', { plan: { ...approved, upToDate: false }, needs: [need({ changed: true })] }, 'approve', 'needs', /may do more/, 'Review and approve'],
    ['approved, and it waits for a time', { item: item({ ...fresh, isActive: false, inactiveReason: 'choose_time', repeatInterval: null }), latest: null }, 'choose_time', 'needs', /Choose when it runs/, 'Choose a time'],
    ['its limit is used up', { item: item({ isActive: false, inactiveReason: 'budget' }) }, 'budget', 'needs', /limit/, 'See the limit'],
    ['paused, whatever its last run was', { item: item({ isActive: false, inactiveReason: 'owner' }) }, 'paused', 'paused', /^Paused\. Nothing runs/, 'Resume'],
    ['the failed run was put aside', { latest: failed, item: item({ lastStatus: 'error' }) }, 'failed', 'failed', /needs another sign-in/, 'Run it again'],
    ['newer steps were approved after the failed run', { latest: failed, item: item({ lastStatus: 'error' }), plan: { ...approved, approved: { ...approved.approved!, approvedAt: '2026-11-24T08:00:00.000Z' } } }, 'failed', 'failed', /before you approved these steps/, 'Run it again'],
    ['a colleague asks for its results', { needs: [need({ kind: 'hand_off' })] }, 'colleague', 'needs', /asks for the results/, 'Look and answer'],
    ['it goes on running by itself', {}, 'scheduled', 'scheduled', /^The latest result is ready\.$/, 'Open result'],
    ['it goes on, and there was nothing to do', { latest: run({ producedOutput: false, result: '' }) }, 'scheduled', 'scheduled', /^Nothing to do this time\.$/, null],
    ['it goes on after its owner stopped a run', { latest: run({ status: 'stopped', result: '' }), item: item({ lastStatus: 'stopped' }) }, 'scheduled', 'scheduled', /^You stopped the last run\.$/, null],
    ['its first run is planned', { item: item(fresh), latest: null }, 'scheduled', 'scheduled', /^Next run: /, null],
    ['its one run is done', { item: once() }, 'result', 'done', /^Your result is ready\.$/, 'Open result'],
    ['its one run was stopped by its owner', { item: once({ lastStatus: 'stopped' }), latest: run({ status: 'stopped', result: '' }) }, 'stopped', 'stopped', /^You stopped the last run\.$/, 'Run it again'],
    ['it can be run whenever', { item: item({ ...fresh, repeatInterval: null, nextRunAt: null }), latest: null }, 'ready', 'scheduled', /not run yet/, 'Run now'],
];

describe('taskMoment', () => {
    it.each(ROWS)('%s', (_name, over, kind, status, message, next) => {
        const given = facts(over);
        const moment = taskMoment(given);
        expect(moment.kind).toBe(kind);
        expect(moment.message).toMatch(message);
        expect(moment.primary?.label ?? null).toBe(next);
        expect(statusOf(given)).toBe(status);
    });

    it('never shows the Markdown of a result, nor the words of the server about a step', () => {
        for (const [, over] of ROWS) expect(taskMoment(facts(over)).message).not.toMatch(/\[ \]|\*\*|TypeError/);
    });

    it('a result that is there can always be opened beside the next step', () => {
        expect(taskMoment(facts({ plan: tested('passed'), needs: [need({})] })).more).toEqual([{ do: 'open', view: 'result', label: 'Open result' }]);
        expect(taskMoment(facts({ plan: tested('passed'), latest: null, needs: [need({})] })).more).toEqual([]);
    });

    it('a run that waits is never a result, whatever the server says there is to read', () => {
        for (const needs of [[], [need({ kind: 'send', runId: 'r1' })]]) {
            const moment = taskMoment(facts({ latest: waits, needs }));
            expect([moment.primary, ...moment.more].map((action) => action?.label)).not.toContain('Open result');
            expect(moment.message).not.toMatch(/ready|under Approvals/);
        }
    });

    it('other ways are offered only where there are any', () => {
        const more = (cause: NeedCardData['cause']) => taskMoment(facts({ plan: undefined, latest: null, needs: [need({ kind: 'setup', cause })] })).more.map((action) => action.label);
        expect(more('unclear')).toEqual(['Other ways']);
        expect(more('no_model')).toEqual([]);
    });

    it('a test that failed names its step and why, also when it is read again much later', () => {
        const plan = tested('failed', { tried: { ...tested('failed').tried!, problems: ["'Read the mail' did not work."] } });
        const failedTest = tryState({ status: 'error', steps: [{ id: 'read', title: 'Read the mail', status: 'error' }] as PlanTryState['steps'] });
        const later = taskMoment(facts({ plan, failedTest }));
        expect(later.message).toBe('The test stopped at “Read the mail”. Nothing was changed or sent.');
        expect(later.about).toBe("The test stopped at “Read the mail”. Nothing was changed or sent. 'Read the mail' did not work.");
        expect(later).toEqual(taskMoment(facts({ plan, here: { tryState: failedTest } })));
    });

    it('a failed run offers what happened and Bee beside running it again', () => {
        const { more } = taskMoment(facts({ latest: failed, needs: [need({ kind: 'fix', problem: 'step', runId: 'r1' })] }));
        expect(more.map((action) => action.label)).toEqual(['See what happened', 'Ask Bee to fix it']);
    });
});

describe('what this screen just did', () => {
    const here = { tryState: tryState() };

    it('a test of approved steps that passed is told, and no longer once something newer happened', () => {
        expect(taskMoment(facts({ here })).message).toBe('Tested just now on your real data. Nothing was changed or sent.');
        expect(taskMoment(facts({ here: {} })).kind).toBe('scheduled');
    });

    it('a test that stopped names the step in plain words; the verdict is the server’s once it has one', () => {
        const stopped = tryState({ status: 'error', error: 'x', steps: [{ id: 'read', title: 'Read the mail', status: 'error' }] as PlanTryState['steps'] });
        expect(taskMoment(facts({ plan: tested('failed'), here: { tryState: stopped } })).message).toBe('The test stopped at “Read the mail”. Nothing was changed or sent.');
        expect(taskMoment(facts({ plan: tested('failed'), here })).kind).toBe('test_failed');
    });

    it('does not trust the previous test of the same steps while the plan refreshes', () => {
        const tried = { ...tested('passed').tried!, tryId: 'earlier', problems: ['Earlier explanation.'] };
        const plan = { ...approved, tried };
        const failedHere = taskMoment(facts({ plan, here: { tryState: tryState({ status: 'error' }) } }));
        expect(failedHere.kind).toBe('test_failed');
        expect(failedHere.about).toBeUndefined();
        expect(taskMoment(facts({ plan: { ...approved, tried: { ...tried, status: 'failed' } }, here })).kind).toBe('test_passed');
        expect(taskMoment(facts({ here: { tryState: tryState({ problems: ['Missing input'] }) } })).kind).toBe('test_failed');
    });

    it('never counts a cancelled test as passing or a problem with the steps', () => {
        expect(taskMoment(facts({ here: { tryState: tryState({ status: 'cancelled' }) } })).kind).toBe('scheduled');
    });

    it('says why the test could not start and why the steps could not be made', () => {
        expect(taskMoment(facts({ here: { testError: 'Your budget is used up.' } })).message).toBe('The test could not start: Your budget is used up.');
        expect(taskMoment(facts({ here: { makeError: 'Too many requests.' } })).message).toBe('I could not make the steps: Too many requests.');
        expect(taskMoment(facts({ plan: { ...approved, job: job({}) }, here: { followedMaking: true } })).kind).toBe('make_failed');
    });

    it('a making that failed is the past once a run or an approval came after it', () => {
        const plan = { ...approved, job: job({}) };
        expect(taskMoment(facts({ plan, here: { followedMaking: true }, latest: run({ startedAt: '2026-11-24T09:00:00.000Z' }) })).kind).toBe('scheduled');
        expect(taskMoment(facts({ plan })).kind).toBe('scheduled');
    });
});
