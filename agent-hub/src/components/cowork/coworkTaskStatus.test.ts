// The one status vocabulary of a task (./coworkTaskStatus.ts), from the task and the cards that wait for its owner.
import { describe, expect, it } from 'vitest';
import { taskStatus, taskStatusLabel } from './coworkTaskStatus';
import type { NeedCardKind } from './coworkNeedsModel';
import type { CoworkItem } from '@/api/cowork.types';

const item = (over: Partial<CoworkItem> = {}): CoworkItem => ({
    id: 'w1', title: 'Weekly digest', prompt: 'Summarise the week', isActive: true, repeatInterval: 'weekly',
    lastStatus: 'success', lastRunAt: '2026-11-23T08:00:00.000Z', runCount: 3, ...over,
});
const card = (kind: NeedCardKind, itemId = 'w1') => ({ itemId, kind });
const t = (_key: string | undefined, fallback?: unknown) => String(fallback);

describe('taskStatus', () => {
    const once = (over: Partial<CoworkItem> = {}) => item({ repeatInterval: null, ...over });

    it('a good last run of one that runs once is Done; one that found nothing to do says so', () => {
        expect(taskStatus(once())).toBe('done');
        expect(taskStatus(once(), [], { outcome: 'nothing_to_do' })).toBe('nothing');
    });

    it('one that goes on running by itself is On, however its last run went; one stopped by its owner is no failure', () => {
        expect(taskStatus(item())).toBe('scheduled');
        expect(taskStatus(item({ lastStatus: 'stopped' }))).toBe('scheduled');
        expect(taskStatus(item({ triggerKind: 'app_event', repeatInterval: null }))).toBe('scheduled');
        expect(taskStatus(once({ lastStatus: 'stopped' }))).toBe('stopped');
    });

    it('one predicate says it runs: a run of it that is still open, however the server says so', () => {
        expect(taskStatus(item({ running: true }))).toBe('running');
        expect(taskStatus(item({ planJob: { status: 'running' } as CoworkItem['planJob'] }))).toBe('making');
    });

    it('why it is off decides: paused by its owner, over, or waiting for them', () => {
        const off = (inactiveReason: CoworkItem['inactiveReason'], over: Partial<CoworkItem> = {}) => taskStatus(once({ isActive: false, inactiveReason, ...over }));
        expect(off('owner', { lastStatus: null, lastRunAt: null, runCount: 0 })).toBe('paused');
        expect(off('ended')).toBe('done');
        expect(off('choose_time')).toBe('needs');
        expect(off('review')).toBe('needs');
        expect(off('budget')).toBe('needs');
        expect(off('sign_in')).toBe('failed');
    });

    it('steps that wait for their owner are Needs you before the card that says so is read', () => {
        expect(taskStatus(item(), [], { waits: true })).toBe('needs');
    });

    it('one job whose own moment is still to come is On, also after a run by hand', () => {
        expect(taskStatus(once({ isActive: true, inactiveReason: null, nextRunAt: new Date(Date.now() + 3_600_000).toISOString() }))).toBe('scheduled');
    });

    it.each([['make', 'thinking', 'making'], ['make', 'trying', 'testing'], ['change', 'trying', 'changing']])('its steps are worked on by the server (%s, %s): %s, whatever page started that', (kind, phase, status) => {
        const job = { status: 'running', kind, phase } as CoworkItem['planJob'];
        expect(taskStatus(item({ planJob: job }), [card('setup')])).toBe(status);
    });

    it('its one start is due and nothing of it runs yet: Starting, and Running once a run of it is open', () => {
        const due = once({ lastStatus: null, lastRunAt: null, runCount: 0, nextRunAt: '2026-11-23T08:00:00.000Z' });
        expect(taskStatus(due)).toBe('starting');
        expect(taskStatus({ ...due, running: true })).toBe('running');
    });

    it('never ran: Scheduled', () => {
        expect(taskStatus(item({ lastStatus: null, lastRunAt: null, runCount: 0 }))).toBe('scheduled');
    });

    it('Testing while its steps are tried, Running while a run is open', () => {
        expect(taskStatus(item(), [card('fix')], { work: 'testing' })).toBe('testing');
        expect(taskStatus(item({ lastStatus: 'running' }))).toBe('running');
        expect(taskStatus(item({ lastStatus: 'success', currentRunStartedAt: '2026-11-24T08:00:00.000Z' }))).toBe('running');
    });

    it('a card that says something is wrong makes it Failed, one that asks makes it Needs you; only its own cards count', () => {
        for (const kind of ['fix', 'repair', 'sign_in'] as const) expect(taskStatus(item(), [card(kind)])).toBe('failed');
        for (const kind of ['check', 'first_test', 'setup', 'send', 'review', 'hand_off', 'invitation'] as const) expect(taskStatus(item(), [card(kind)])).toBe('needs');
        expect(taskStatus(item(), [card('check'), card('fix')])).toBe('failed');
        expect(taskStatus(item(), [card('fix', 'someone-else')])).toBe('scheduled');
    });

    it('a last run that failed, or a sign-in that ran out, is Failed, also when the server paused the task for it', () => {
        expect(taskStatus(item({ lastStatus: 'error' }))).toBe('failed');
        expect(taskStatus(item({ lastStatus: 'needs_reauth', isActive: false }))).toBe('failed');
        expect(taskStatus(item({ lastStatus: 'incomplete' }))).toBe('failed');
    });

    it('switched off while it would start by itself: Paused, over a question; a finished one-off stays Done', () => {
        expect(taskStatus(item({ isActive: false }))).toBe('paused');
        expect(taskStatus(item({ isActive: false }), [card('first_test')])).toBe('paused');
        expect(taskStatus(item({ isActive: false, triggerKind: 'app_event', repeatInterval: null }))).toBe('paused');
        expect(taskStatus(item({ isActive: false, repeatInterval: null }))).toBe('done');
    });

    it('a run that waits for a decision or a review is Needs you without a card too', () => {
        expect(taskStatus(item({ lastStatus: 'waiting' }))).toBe('needs');
        expect(taskStatus(item({ lastStatus: 'needs_review' }))).toBe('needs');
    });

    it('a task that waits for its steps is Needs you before it ever ran, with or without its card on screen yet', () => {
        const waits = { steps: 'wanted' as const, cause: null, since: null, sendsTo: null, askFirst: null, canUndo: false };
        const fresh = item({ lastStatus: null, lastRunAt: null, runCount: 0, setup: waits, planId: null });
        expect(taskStatus(fresh)).toBe('needs');
        expect(taskStatus({ ...fresh, setup: { ...waits, steps: 'failed', cause: 'unclear' } }, [card('setup')])).toBe('needs');
        expect(taskStatus(fresh, [], { work: 'testing' })).toBe('testing');
        expect(taskStatus({ ...fresh, planId: 'plan-1' })).toBe('scheduled');
        expect(taskStatus({ ...fresh, setup: { ...waits, steps: 'ai' } })).toBe('scheduled');
    });

    it('says each status in the shared words', () => {
        expect(['done', 'failed', 'needs', 'scheduled', 'starting', 'running', 'making', 'changing', 'testing', 'stopping', 'paused', 'nothing', 'stopped'].map((s) => taskStatusLabel(s as never, t)))
            .toEqual(['Done', 'Failed', 'Needs you', 'On', 'Starting', 'Running', 'Making the steps', 'Working on a change', 'Testing', 'Stopping', 'Paused', 'Nothing to do', 'Stopped']);
    });
});
