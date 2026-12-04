/**
 * Lockstep: the review pieces' rules against the web's automation
 * Builder/chat/* files they port.
 *
 *   DIFFERENTIAL  planBuild.ts ↔ chat/planBuild.ts; stripListMarker ↔
 *                 chat/markdownText.ts; answersToText ↔ chat/questionAnswers.ts;
 *                 planWaitingText ↔ PlanReview.tsx waitingText; awaitsReview ↔
 *                 BuildTab.tsx awaitsReview — the web functions run beside the
 *                 ports on the same inputs.
 *   TEXTUAL       the state rules PlanInlineCard.tsx and PlanReview.tsx keep
 *                 inline, the section order, and how QuestionsCard.tsx builds
 *                 the answers it sends.
 */

import { loadWebFunctions, loadWebModule, webSourceText } from '@/shared/testing/webModule';

import * as mine from './planBuild';
import { answersToText, collectAnswers, inlinePlanState, planReviewState, planSections, planWaitingText, stripListMarker } from './planModel';
import type { BuilderPlan } from './types';

const CHAT = 'components/automation/Builder/chat';
const t = (_key: string, fallback: string, params?: Record<string, string | number>) =>
    fallback.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? ''));

type PlanLike = mine.ReviewPlanLike | null;
const web = loadWebModule<typeof mine>(`${CHAT}/planBuild.ts`);
const { stripListMarker: webStrip } = loadWebModule<{ stripListMarker: (line: unknown) => string }>(`${CHAT}/markdownText.ts`);
const { answersToText: webAnswers } = loadWebModule<{ answersToText: typeof answersToText }>(`${CHAT}/questionAnswers.ts`);
const { waitingText } = loadWebFunctions<{ waitingText: typeof planWaitingText }>(`${CHAT}/PlanReview.tsx`, ['waitingText']);
const { awaitsReview } = loadWebFunctions<{ awaitsReview: (plan: PlanLike) => boolean }>('components/automation/Builder/BuildTab.tsx', ['awaitsReview']);

const STATUSES = [undefined, null, '', 'review', 'building', 'paused', 'built', 'rejected'];
const PLANS: PlanLike[] = [null, {}, { id: '' }, ...STATUSES.flatMap((status) => [{ id: 'p1', status }, { id: 'p1', status, pauseAfterStep: true }])];

describe('which plan a message belongs to', () => {
    it.each(PLANS.map((p, i) => [i, p] as const))('plan %i: in progress, its id and waiting as on the web', (_i, plan) => {
        expect(mine.isPlanInProgress(plan)).toBe(web.isPlanInProgress(plan));
        expect(mine.inProgressPlanId(plan)).toBe(web.inProgressPlanId(plan));
        expect(mine.awaitsReview(plan)).toBe(awaitsReview(plan));
        for (const questionsPlanId of [null, 'p1', 'p2']) {
            for (const answering of [false, true]) {
                expect(mine.followUpPlanId({ plan, questionsPlanId, answering })).toBe(web.followUpPlanId({ plan, questionsPlanId, answering }));
            }
        }
    });

    it('reads statuses as the web does', () => {
        for (const s of STATUSES) expect(mine.isPlanStatusInProgress(s)).toBe(web.isPlanStatusInProgress(s));
    });
});

describe('the text helpers', () => {
    it('strips a list marker as the web does', () => {
        for (const line of ['1. Read', '- Read', '* **Bold** first', '**Bold** first', '1.5 seconds', '3 retries', '  2) - x', '•  dot', '-', '', null, 42]) {
            expect(stripListMarker(line)).toBe(webStrip(line));
        }
    });

    it('writes the answers as the web does', () => {
        const cases = [[], [{ prompt: 'Which inbox?', answer: 'Work' }], [{ prompt: 'Line\n  two', answer: ' A\nB ', suggested: true }, { prompt: 'Q2', answer: 'x' }]];
        for (const answers of cases) expect(answersToText(answers)).toBe(webAnswers(answers));
    });

    it('says what the plan waits for as the web does', () => {
        for (const status of STATUSES) for (const stopped of [false, true]) expect(planWaitingText(t, status, stopped)).toBe(waitingText(t, status, stopped));
    });
});

describe('the rules the web components keep inline', () => {
    const inline = webSourceText(`${CHAT}/PlanInlineCard.tsx`);
    const review = webSourceText(`${CHAT}/PlanReview.tsx`);
    const questions = webSourceText(`${CHAT}/QuestionsCard.tsx`);

    it('PlanInlineCard: built, building while a turn runs, and a button for review, paused or a stopped build', () => {
        expect(inline).toContain("if (plan.status === 'built') return <StatusLine status=\"built\"");
        expect(inline).toContain("if (plan.status === 'building' && running) return <StatusLine status=\"building\"");
        expect(inline).toContain("if (running || !['review', 'paused', 'building'].includes(plan.status ?? '')) return null;");
        expect(inline).toContain("plan.status === 'review' ? t('automations.assistant.build_plan'");
        const plan = (status: string) => ({ id: 'p', status }) as unknown as BuilderPlan;
        expect(inlinePlanState(plan('built'), true)).toEqual({ kind: 'built' });
        expect(inlinePlanState(plan('building'), true)).toEqual({ kind: 'building' });
        expect(inlinePlanState(plan('building'), false)).toEqual({ kind: 'action', resume: true });
        expect(inlinePlanState(plan('review'), false)).toEqual({ kind: 'action', resume: false });
        expect(inlinePlanState(plan('review'), true)).toBeNull();
        expect(inlinePlanState(plan('rejected'), false)).toBeNull();
    });

    it('PlanReview: a stopped build, what can be built, the section order', () => {
        expect(review).toContain("const stopped = plan.status === 'building' && !running;");
        expect(review).toContain("const canBuild = plan.status === 'review' || plan.status === 'paused' || stopped;");
        const order = [...review.matchAll(/\['(steps|assumptions|prerequisites|tests)', t\('([^']+)', '([^']+)'\)/g)].map((m) => [m[1], m[2], m[3]]);
        const plan = { id: 'p', steps: ['1. a'], assumptions: ['b'], prerequisites: ['c'], tests: ['d'] } as unknown as BuilderPlan;
        expect(planSections(plan, (key) => key).map((s) => [s.key, s.title])).toEqual(order.map(([k, key]) => [k, key]));
        expect(planSections(plan, t).map((s) => s.title)).toEqual(order.map(([, , en]) => en));
        expect(planSections(plan, t)[0]?.lines).toEqual(['a']);
        expect(planReviewState({ ...plan, status: 'building' }, false)).toMatchObject({ stopped: true, canBuild: true });
    });

    it('QuestionsCard: a typed answer wins while its row is on, else the pick (default the recommendation)', () => {
        expect(questions).toContain("const typed = (x: BuilderQuestion) => (otherOn[x.id] ? (otherText[x.id] || '').trim() : '');");
        expect(questions).toContain('const list = questions.map(x => ({ prompt: x.prompt, answer: typed(x) || x.options[chosen(x)], suggested: !typed(x) && chosen(x) === 0 }));');
        const qs = [{ id: 'a', prompt: 'A?', options: ['1', '2'], header: null }, { id: 'b', prompt: 'B?', options: ['x'], header: null }];
        expect(collectAnswers(qs, { picked: { a: 1 }, otherOn: { b: true }, otherText: { b: ' mine ' } })).toEqual([
            { prompt: 'A?', answer: '2', suggested: false },
            { prompt: 'B?', answer: 'mine', suggested: false },
        ]);
        expect(collectAnswers(qs, { picked: {}, otherOn: { a: true }, otherText: { a: '  ' } })[0]).toEqual({ prompt: 'A?', answer: '1', suggested: true });
    });
});
