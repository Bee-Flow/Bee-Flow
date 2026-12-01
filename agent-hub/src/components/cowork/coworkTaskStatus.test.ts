// The one status vocabulary of a task (./coworkTaskStatus.ts): Done · Ran · Failed · Needs you · On · Running ·
// Testing · Paused · Nothing to do, from the task and the cards that wait for its owner.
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
    const once = (over: Partial<CoworkItem> = {}) => item({ repeatInterval: null, isActive: false, inactiveReason: 'ended', ...over });

    it('one job that ran is Done; one that found nothing to do says so; one its owner stopped just Ran', () => {
        expect(taskStatus(once())).toBe('done');
        expect(taskStatus(once(), [], { outcome: 'nothing_to_do' })).toBe('nothing');
        expect(taskStatus(once({ lastStatus: 'stopped' }))).toBe('ran');
    });

    it('what comes back is On after a run, not done; so is one job whose own moment is still to come', () => {
        expect(taskStatus(item())).toBe('scheduled');
        expect(taskStatus(item({ lastStatus: 'stopped' }))).toBe('scheduled');
        expect(taskStatus(item({ repeatInterval: null, triggerKind: 'app_event' }))).toBe('scheduled');
        expect(taskStatus(once({ isActive: true, inactiveReason: null, nextRunAt: new Date(Date.now() + 3_600_000).toISOString() }))).toBe('scheduled');
    });

    it('why it is off decides: its owner paused it, it waits for their look or a time, or the server stopped it', () => {
        const fresh = { lastStatus: null, lastRunAt: null, runCount: 0 };
        expect(taskStatus(once({ ...fresh, inactiveReason: 'owner' }))).toBe('paused');
        for (const inactiveReason of ['review', 'choose_time'] as const) expect(taskStatus(item({ ...fresh, isActive: false, inactiveReason }))).toBe('needs');
        for (const inactiveReason of ['budget', 'sign_in'] as const) expect(taskStatus(item({ isActive: false, inactiveReason }))).toBe('failed');
    });

    it('its steps are being made on the server: Testing, whatever page started that', () => {
        const job = { status: 'running', kind: 'make' } as CoworkItem['planJob'];
        expect(taskStatus(item({ planJob: job }), [card('setup')])).toBe('testing');
        expect(taskStatus(item({ running: true }))).toBe('running');
    });

    it('never ran: Scheduled', () => {
        expect(taskStatus(item({ lastStatus: null, lastRunAt: null, runCount: 0 }))).toBe('scheduled');
    });

    it('Testing while Cowork sets up its steps, Running while a run is open', () => {
        expect(taskStatus(item(), [card('fix')], { testing: true })).toBe('testing');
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
        expect(taskStatus(fresh, [], { testing: true })).toBe('testing');
        expect(taskStatus({ ...fresh, planId: 'plan-1' })).toBe('scheduled');
        expect(taskStatus({ ...fresh, setup: { ...waits, steps: 'ai' } })).toBe('scheduled');
    });

    it('says each status in the shared words', () => {
        expect(['done', 'failed', 'needs', 'scheduled', 'running', 'testing', 'paused', 'nothing', 'ran'].map((s) => taskStatusLabel(s as never, t)))
            .toEqual(['Done', 'Failed', 'Needs you', 'On', 'Running', 'Testing', 'Paused', 'Nothing to do', 'Ran']);
    });
});
