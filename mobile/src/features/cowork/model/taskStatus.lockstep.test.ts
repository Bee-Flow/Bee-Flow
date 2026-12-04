/**
 * The task status held to the web's: agent-hub components/cowork/coworkTaskStatus.ts and the card kinds of
 * coworkNeedsModel.ts `needCards`, run beside the port on the same tasks.
 */

import { CLIENT_DICT, SERVER_DICT, readDict } from '@/core/i18n/dictionaryText';
import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { BLOCKS, statusCardOf, taskStatus, taskStatusLabel, type StatusCard, type TaskWork } from './taskStatus';
import type { CoworkNeed, CoworkSchedule } from './types';

type WebStatus = (item: unknown, cards?: readonly unknown[], facts?: { work?: TaskWork | null; outcome?: string }) => string;
const web = loadWebModule<{ taskStatus: WebStatus; taskStatusLabel: (s: string, t: (k: string, en: string) => string) => string }>(
    'components/cowork/coworkTaskStatus.ts',
);
const webNeeds = loadWebModule<{ needCards: (needs: unknown[], items: unknown[]) => { kind: keyof typeof BLOCKS; itemId: string }[]; BLOCKS: typeof BLOCKS }>(
    'components/cowork/coworkNeedsModel.ts',
);

const HOUR = 3_600_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

const base: CoworkSchedule = {
    id: 'w1', userId: 'u', title: 'T', prompt: 'p', repeatInterval: null, daysOfWeek: null, timeOfDay: null,
    nextRunAt: null, lastRunAt: null, lastResult: null, lastStatus: null, isActive: true, modelTier: null, runCount: 0,
    timezone: null, agentId: null, conversationId: null, createdAt: null, inactiveReason: null, triggerKind: 'schedule', trigger: null,
    planId: null, planAutomationId: null, openReviewCount: 0, currentRunStartedAt: null, running: false, monthlyBudget: null,
    setup: null, planJob: null,
};

const ITEMS: Partial<CoworkSchedule>[] = [
    {},
    { repeatInterval: 'daily', nextRunAt: iso(HOUR) },
    { isActive: false, inactiveReason: 'owner', repeatInterval: 'weekly' },
    { isActive: false, inactiveReason: null, repeatInterval: 'weekly' },
    { isActive: false, inactiveReason: null },
    { isActive: false, inactiveReason: 'review' },
    { isActive: false, inactiveReason: 'choose_time' },
    { isActive: false, inactiveReason: 'budget' },
    { isActive: false, inactiveReason: 'sign_in' },
    { isActive: false, inactiveReason: 'ended', lastRunAt: iso(-HOUR), runCount: 1, lastStatus: 'success' },
    { lastStatus: 'running' },
    { currentRunStartedAt: iso(-HOUR) },
    { running: true },
    { lastStatus: 'failed', lastRunAt: iso(-HOUR), runCount: 1 },
    { lastStatus: 'needs_review', lastRunAt: iso(-HOUR), runCount: 1 },
    { lastStatus: 'stopped', lastRunAt: iso(-HOUR), runCount: 1 },
    { lastStatus: 'success', lastRunAt: iso(-HOUR), runCount: 1, nextRunAt: iso(-2 * HOUR) },
    { nextRunAt: iso(-60_000) },
    { nextRunAt: iso(HOUR) },
    { setup: { steps: 'wanted', sendsTo: null, askFirst: null, canUndo: false } },
    { setup: { steps: 'failed', sendsTo: null, askFirst: null, canUndo: false }, planId: 'p1' },
    { planJob: { kind: 'make', status: 'running', phase: 'thinking' } },
    { planJob: { kind: 'make', status: 'running', phase: 'trying' } },
    { planJob: { kind: 'change', status: 'running', phase: null } },
    { triggerKind: 'app_event' },
    { triggerKind: 'app_event', isActive: false, inactiveReason: null },
];

const NEEDS: CoworkNeed[] = [
    { kind: 'decision', itemId: 'w1', title: 'T', plan: null, approvalId: 'a1' },
    { kind: 'review', itemId: 'w1', title: 'T', plan: null },
    { kind: 'sign_in', itemId: 'w1', title: 'T', plan: null },
    { kind: 'sign_in', itemId: 'w1', title: 'T', plan: null, connection: { canResume: true, providers: [] } },
    { kind: 'repair', itemId: 'w1', title: 'T', plan: null, repair: { proposalId: 'r', reasonCode: 'owner_request', stepTitle: null } },
    { kind: 'repair', itemId: 'w1', title: 'T', plan: null, repair: { proposalId: 'r', reasonCode: 'broken_step', stepTitle: null } },
    { kind: 'repair', itemId: 'w1', title: 'T', plan: null },
    { kind: 'incomplete', itemId: 'w1', title: 'T', plan: null },
    { kind: 'ai_failed', itemId: 'w1', title: 'T', plan: null },
    { kind: 'failed', itemId: 'w1', title: 'T', plan: null },
    { kind: 'setup', itemId: 'w1', title: 'T', plan: null },
    { kind: 'plan', itemId: 'w1', title: 'T', plan: 'first' },
    { kind: 'plan', itemId: 'w1', title: 'T', plan: 'changed' },
    { kind: 'plan', itemId: 'w1', title: 'T', plan: 'blocked' },
    { kind: 'plan', itemId: 'w1', title: 'T', plan: 'gone' },
    { kind: 'plan', itemId: 'w1', title: 'T', plan: 'first', tried: 'failed' },
    { kind: 'plan', itemId: 'w1', title: 'T', plan: 'first', stale: true },
    { kind: 'review', itemId: 'other', title: 'O', plan: null },
];

/** What the web's needCards makes of a need, as the status reads it: a plan's exact card kind is a detail of its card. */
function webCard(need: CoworkNeed): StatusCard {
    const [card] = webNeeds.needCards([{ runId: null, since: null, reason: null, ...need }], [{ ...base, id: need.itemId }]);
    return card as unknown as StatusCard;
}

describe('the status of a task', () => {
    it('reads a need as the web card of the same strength', () => {
        expect(webNeeds.BLOCKS).toEqual(BLOCKS);
        for (const need of NEEDS) {
            const mine = statusCardOf(need);
            const theirs = webCard(need);
            const same = need.kind === 'plan' ? BLOCKS[mine.kind] === BLOCKS[theirs.kind] : mine.kind === theirs.kind;
            expect({ need, same }).toEqual({ need, same: true });
        }
    });

    it('is the web status for every task, alone and with every card', () => {
        const seen = new Set<string>();
        for (const over of ITEMS) {
            const item = { ...base, ...over };
            seen.add(taskStatus(item));
            expect({ over, status: taskStatus(item) }).toEqual({ over, status: web.taskStatus(item) });
            for (const need of NEEDS) {
                const status = taskStatus(item, [statusCardOf(need)]);
                expect({ over, need, status }).toEqual({ over, need, status: web.taskStatus(item, [webCard(need)]) });
            }
            expect(taskStatus(item, [], 'stopping')).toBe(web.taskStatus(item, [], { work: 'stopping' }));
            expect(taskStatus(item, [], null, 'nothing_to_do')).toBe(web.taskStatus(item, [], { outcome: 'nothing_to_do' }));
        }
        expect(seen.size).toBeGreaterThanOrEqual(8);
    });

    it('says each status in the web words, from keys both dictionaries hold', () => {
        const t = (_k: string, en: string) => en;
        const statuses = ['done', 'failed', 'needs', 'scheduled', 'starting', 'running', 'making', 'changing', 'testing', 'stopping', 'paused', 'nothing', 'stopped'] as const;
        for (const s of statuses) expect(taskStatusLabel(s, t)).toBe(web.taskStatusLabel(s, t));
        const client = readDict(CLIENT_DICT);
        const server = readDict(SERVER_DICT);
        const src = webSourceText('components/cowork/coworkTaskStatus.ts');
        for (const m of src.matchAll(/\['(cowork_[a-z_.]+)', '/g)) {
            const key = m[1] as string;
            expect({ key, client: client.has(key), server: server.has(key) }).toEqual({ key, client: true, server: true });
        }
    });
});
