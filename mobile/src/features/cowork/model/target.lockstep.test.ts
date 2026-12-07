/**
 * A task's target held to the web's: agent-hub components/cowork/coworkGoalModel.ts (goalCountText) and the lines of
 * task/TaskSetTarget.tsx (targetLine, checkLine, checkWordsOf), run beside the port on goals read through the phone's reader.
 */

import { loadWebFunctions, loadWebModule } from '@/shared/testing/webModule';

import { checkLine, checkWordsOf, goalCountText, targetLine } from './target';
import { readGoal } from '../api/goal';

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;
const t: T = (_k, en, params) => en.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));

const model = loadWebModule<{ goalCountText: (count: unknown, t: T) => string }>('components/cowork/coworkGoalModel.ts');
const web = loadWebFunctions<{ targetLine: (goal: unknown, t: T) => string | null; checkLine: (goal: unknown, t: T) => string; checkWordsOf: (goal: unknown) => string | null }>(
    'components/cowork/task/TaskSetTarget.tsx',
    ['targetLine', 'checkLine', 'checkWordsOf'],
    { goalCountText: model.goalCountText },
);

const check = (readsOnly: boolean) => ({ automationId: 'a', steps: [{ id: 's', title: 'Count answered mails', type: 'x', effect: 'reads', app: null, depth: 0 }], readsOnly, findings: [], fingerprint: 'f'.repeat(64) });
const goal = (over: Record<string, unknown>) => ({
    sentence: 'Every supplier mail answered within two working days', targetPercent: 90, check: null, approved: null, upToDate: false,
    count: null, results: [], trend: null, ...over,
});
const GOALS = [
    goal({}),
    goal({ check: check(false) }),
    goal({ check: check(true) }),
    goal({ check: check(true), approved: { fingerprint: 'f'.repeat(64), approvedAt: null }, upToDate: true, count: { met: 46, total: 49, percent: 94, period: 'this week', measuredAt: null } }),
    goal({ check: check(true), approved: { fingerprint: 'e'.repeat(64), approvedAt: null }, upToDate: false, count: { met: 3, total: 4, percent: 75, period: null, measuredAt: null } }),
    goal({ check: check(true), checkSummary: 'Each run counts the answered mail. Teams is not connected, so its chats are not counted.' }),
    goal({ check: check(true), checkSummary: '   ' }),
    goal({ check: null, checkSummary: 'Each run counts the answered mail.' }),
    goal({ check: check(true), checkSummary: 'Each run counts the answered mail.', approved: { fingerprint: 'f'.repeat(64), approvedAt: null }, upToDate: true }),
    goal({ check: check(true), checkSummary: 'Each run counts the answered mail.', approved: { fingerprint: 'e'.repeat(64), approvedAt: null }, upToDate: false }),
];

describe('the target of a task', () => {
    it('reads its line and where its check stands in the web words', () => {
        for (const raw of GOALS) {
            const mine = readGoal({ goal: raw });
            if (!mine) throw new Error('no goal read');
            expect(targetLine(mine, t)).toBe(web.targetLine(raw, t));
            expect(checkLine(mine, t)).toBe(web.checkLine(raw, t));
            expect(checkWordsOf(mine)).toBe(web.checkWordsOf(raw));
            expect(goalCountText(mine.count, t)).toBe(model.goalCountText(raw.count, t));
        }
        expect(targetLine(readGoal({ goal: null }), t)).toBe(web.targetLine(null, t));
    });
});
