// The pure words and numbers of the Cowork library: filters, "step n of m", the counts, the chat offer's test
// for a recurring request, and the one line a waiting card becomes in the bell's drawer.
import { describe, expect, it } from 'vitest';
import type { CoworkItem } from '@/api/cowork.types';
import type { NeedCardData } from '../coworkNeedsModel';
import { isRecurringRequest } from '../makeAssignment';
import { waitingOf } from '../workCounts';
import { filterAssignments, previewItems, runningStep, searchAssignments, shownAsCard, statusesOf, waitingCount } from './assignmentModel';
import { needLine } from './needWords';

const t = (_key: string, en: string, params?: Record<string, unknown>) => en.replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''));
const item = (id: string, extra: Partial<CoworkItem> = {}): CoworkItem => ({ id, title: id, prompt: 'p', runCount: 1, lastRunAt: '2026-11-20T08:00:00Z', lastStatus: 'success', isActive: true, repeatInterval: 'daily', ...extra });
const card = (kind: NeedCardData['kind'], itemId = 'a', n = 0): NeedCardData => ({ key: `${kind}-${itemId}-${n}`, kind, itemId, title: 'Weekly digest' });

describe('filters', () => {
    it('matches every term across title, prompt or shared owner, irrespective of case, order and accents', () => {
        const one = item('Résumé', { prompt: 'Check the Friday meeting' });
        const other = item('Self review');
        expect(searchAssignments([one, other], '  FRIDAY  resume ')).toEqual([one]);
        expect(searchAssignments([one, other], 'friday self')).toEqual([]);
        const shared = { title: 'Focus time', ownerName: 'Léa Peters' };
        expect(searchAssignments([shared], 'lea FOCUS')).toEqual([shared]);
    });

    it('keeps a just-paused task accessible without crowding out live work or repeating a waiting card', () => {
        const future = new Date(Date.now() + 120_000).toISOString();
        const pending = item('waiting');
        const running = item('live', { running: true });
        const paused = item('paused', { isActive: false, inactiveReason: 'owner' });
        const soon = item('soon', { nextRunAt: future });
        const later = item('later', { nextRunAt: new Date(Date.now() + 240_000).toISOString() });
        const all = [pending, later, paused, running, soon];
        const needs = [card('review', 'waiting')];
        const statuses = statusesOf(all, needs);
        const recent = { id: 'paused', index: 0 };
        expect(previewItems(all, needs, statuses, 3, null)).toEqual([running, soon, later]);
        expect(previewItems(all, needs, statuses, 2, recent)).toEqual([running, paused]);
        expect(previewItems(all, needs, statuses, 1, recent)).toEqual([running]);
        expect(previewItems([soon, later, paused], [], statuses, 3, recent)).toEqual([paused, soon, later]);
        expect(all[0]).toBe(pending);
    });

    const later = new Date(Date.now() + 86_400_000).toISOString();
    const items = [
        item('on'), item('paused', { isActive: false, inactiveReason: 'owner' }), item('failed', { lastStatus: 'error' }), item('asks'),
        item('once', { repeatInterval: null, isActive: false, inactiveReason: 'ended' }),
        item('later', { repeatInterval: null, nextRunAt: later, runCount: 0, lastRunAt: null, lastStatus: null }),
        item('mail', { repeatInterval: null, triggerKind: 'app_event' }),
        item('live', { repeatInterval: null, isActive: false, running: true }),
        item('waits', { isActive: false, inactiveReason: 'review', runCount: 0, lastRunAt: null, lastStatus: null }),
    ];
    const cards = [card('review', 'asks'), card('fix', 'failed'), card('check', 'waits'), card('review', 'live')];
    const statuses = statusesOf(items, cards);
    const kept = (filter: Parameters<typeof filterAssignments>[1]) => filterAssignments(items, filter, statuses).map((i) => i.id);

    it('On is what will still do something, Finished what did its one job, and no job is both', () => {
        expect(kept('all')).toEqual(items.map((i) => i.id));
        expect(kept('on')).toEqual(['on', 'failed', 'asks', 'later', 'mail', 'live']);
        expect(kept('paused')).toEqual(['paused']);
        expect(kept('finished')).toEqual(['once']);
    });

    it('what a card under Needs you shows is not listed again, unless it is on the go', () => {
        expect([...shownAsCard(items, cards, statuses)]).toEqual(['failed', 'asks', 'waits']);
    });
});

describe('a run on the go', () => {
    it('says the step that runs now, else the first that waits', () => {
        expect(runningStep([{ status: 'passed' }, { status: 'running' }, { status: 'pending' }])).toEqual({ step: 2, total: 3 });
        expect(runningStep([{ status: 'passed' }, { status: 'pending' }])).toEqual({ step: 2, total: 2 });
        expect(runningStep([{ status: 'passed' }])).toBeNull();
        expect(runningStep(undefined)).toBeNull();
    });
});

describe('the counts', () => {
    it('counts each card once', () => {
        expect(waitingCount([card('review'), card('review'), card('check', 'b')])).toBe(2);
    });

    it('a Cowork message that waits to be sent is an approval: counted once, the other approvals on top', () => {
        expect(waitingOf([card('send'), card('review', 'b')], 1)).toEqual({ total: 2, otherApprovals: 0 });
        expect(waitingOf([card('send'), card('review', 'b')], 3)).toEqual({ total: 4, otherApprovals: 2 });
        expect(waitingOf([card('send')], 0)).toEqual({ total: 1, otherApprovals: 0 });
        expect(waitingOf([], 0)).toEqual({ total: 0, otherApprovals: 0 });
    });
});

describe('the drawer line of a waiting card', () => {
    it('says what it is with one button', () => {
        expect(needLine(card('send'), t)).toEqual({ text: 'Approve: send “Weekly digest”', action: 'Review' });
        expect(needLine(card('review'), t)).toEqual({ text: 'Bee has a question about “Weekly digest”', action: 'Answer' });
        expect(needLine(card('check'), t).focus).toBe('steps');
    });
});

describe('a recurring request in chat', () => {
    it.each([
        'Every Monday, summarise last week’s meetings',
        'Send me a weekly overview of open invoices',
        'Elke ochtend om 8 uur mijn agenda samenvatten',
        'Whenever a supplier mails, draft a reply',
        'zodra er een factuur binnenkomt, zet hem in de tabel',
    ])('offers it for "%s"', (text) => expect(isRecurringRequest(text)).toBe(true));

    it.each([
        'Summarise this document',
        'Check every file in this folder',
        'Welke vergadering was gisteren?',
        '',
    ])('does not for "%s"', (text) => expect(isRecurringRequest(text)).toBe(false));
});
