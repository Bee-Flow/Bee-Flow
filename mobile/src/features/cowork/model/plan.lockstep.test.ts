/**
 * The Steps section held to the web's plan helpers, run beside the port on the web's own "Supplier radar" plan
 * (agent-hub components/cowork/coworkPlan.fixture.ts), read through the phone's reader.
 */

import { loadWebFunctions, loadWebModule } from '@/shared/testing/webModule';

import { appLabel, canApprove, canTry, planMayDo, planStatusOf, planSteps, plainStepTitle, recipientWord, stepWord, triedLines } from './plan';
import { readPlanState } from '../api/planReaders';

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;
const fixture = loadWebModule<{ englishT: T; planState: (over?: Record<string, unknown>) => Record<string, unknown> }>('components/cowork/coworkPlan.fixture.ts');
const t = fixture.englishT;

const model = loadWebModule<{
    planStatusOf: (s: unknown) => string;
    canApprove: (s: unknown) => boolean;
    canTry: (s: unknown) => boolean;
    appLabel: (a: string) => string;
    appsByEffect: unknown;
}>('components/cowork/coworkPlanModel.ts');
const overview = loadWebFunctions<{ plainStepTitle: typeof plainStepTitle }>('components/cowork/coworkOverviewModel.ts', ['plainStepTitle'], {
    KIND_FALLBACK: { fixed: 'A fixed step', ai: 'An AI step', ask: 'A question for you', deliver: 'A result for you' },
});
const sends = loadWebFunctions<{ recipientWord: typeof recipientWord }>('components/cowork/task/coworkTaskSendsModel.ts', ['recipientWord'], {
    OWNER: 'owner',
    ANY: '*',
});
const task = loadWebFunctions<{
    planSteps: (s: unknown, t: T) => Record<string, unknown>[];
    stepWord: (s: unknown, t: T) => string;
    planMayDo: (s: unknown, t: T) => unknown;
}>('components/cowork/task/coworkTaskModel.ts', ['sortOfPlanStep', 'inRunOrder', 'planSteps', 'sendsWord', 'stepWord', 'planMayDo'], {
    SORT_OF_EFFECT: { reads: 'read', writes: 'change', sends: 'send' },
    appLabel: model.appLabel,
    appsByEffect: model.appsByEffect,
    plainStepTitle: overview.plainStepTitle,
    recipientWord: sends.recipientWord,
    scriptSummary: () => '',
});
const wiring = loadWebModule<{ triedLines: (tried: unknown, t: T) => unknown }>('components/cowork/coworkWiringModel.ts');

const passed = { status: 'passed', current: true, required: true, blocksApproval: false, summary: { reads: [{ title: 'Mail', items: 3 }], ai: 1, held: 0 }, problems: [], rounds: 1, tryId: 'tr1' };
const STATES: Record<string, unknown>[] = [
    fixture.planState(),
    fixture.planState({ automationId: null, draft: null }),
    fixture.planState({ draft: null }),
    fixture.planState({ upToDate: true }),
    fixture.planState({ approved: { version: 1, fingerprint: 'f', approvedAt: null, permissions: { v: 1, grants: [], sends: 'none', ai: false, outsideText: false } }, upToDate: false, stepChanges: [{ id: 'table', title: 'x', kind: 'fixed', change: 'changed' }, { id: 'gone', title: 'y', kind: 'fixed', change: 'removed' }] }),
    fixture.planState({ tried: passed }),
    fixture.planState({ tried: { ...passed, status: 'failed', problems: ['It could not read the mail.'] } }),
    fixture.planState({ tried: { ...passed, blocksApproval: true, status: 'untried', problems: ['A step is missing its folder.'] } }),
    fixture.planState({ tried: { ...passed, current: false } }),
    fixture.planState({ tried: { ...passed, rounds: 3, summary: { reads: [{ title: 'Mail', items: null }], ai: 2, held: 0 } } }),
];

describe('the steps of a task', () => {
    it('stand where the web says they stand, and can be approved and tried when the web says so', () => {
        for (const web of STATES) {
            const mine = readPlanState(web);
            expect([planStatusOf(mine), canApprove(mine), canTry(mine)]).toEqual([model.planStatusOf(web), model.canApprove(web), model.canTry(web)]);
        }
    });

    it('are listed in run order with the web titles, words, apps and Changed marks', () => {
        expect(planSteps(readPlanState(STATES[0]), t)).toHaveLength(7);
        const pick = (s: object) => {
            const r = s as Record<string, unknown>;
            return { id: r.id, title: r.title, sort: r.sort, app: r.app, helper: r.helper, changed: r.changed, to: r.to };
        };
        for (const web of STATES) {
            const mine = readPlanState(web);
            const theirs = task.planSteps(web, t);
            expect(planSteps(mine, t).map(pick)).toEqual(theirs.map(pick));
            expect(planSteps(mine, t).map((s) => stepWord(s, t))).toEqual(theirs.map((s) => task.stepWord(s, t)));
            expect(planMayDo(mine, t)).toEqual(task.planMayDo(web, t));
        }
    });

    it('say their last test in the web words', () => {
        for (const web of STATES) expect(triedLines(readPlanState(web).tried, t)).toEqual(wiring.triedLines(web.tried ?? null, t));
    });

    it('name apps, titles and recipients as the web does', () => {
        for (const app of ['bee-flow', 'google-drive', 'outlook', 'ms_teams', '']) expect(appLabel(app)).toBe(model.appLabel(app));
        const titles = [
            { id: 's1', title: 'outlook_create_draft', kind: 'fixed' as const },
            { id: 's2', title: 's2', kind: 'ai' as const },
            { id: 's3', title: 'ab_1234ef', kind: 'deliver' as const },
            { id: 's4', title: 'code', kind: 'fixed' as const, type: 'code', scriptNumber: 2 },
            { id: 's5', title: 'Send me the digest', kind: 'deliver' as const },
        ];
        for (const step of titles) expect(plainStepTitle(step, t)).toBe(overview.plainStepTitle(step, t));
        for (const who of ['owner', '*', 'a@x.example,b@x.example', null]) expect(recipientWord(who, t)).toBe(sends.recipientWord(who, t));
    });
});
