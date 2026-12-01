// What Bee says above the orb (./orbInsight.ts): how what was just done ended comes first, in plain words, with the
// one next step that matches it.
import { describe, expect, it } from 'vitest';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanState, PlanTryState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { NeedCardData } from '../coworkNeedsModel';
import { orbInsight } from './orbInsight';

const t = ((_key: string, fallback?: string, vars?: Record<string, unknown>) =>
    (fallback ?? _key).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''))) as TranslateFn;
const item = { id: 'w1', title: 'Weekly', isActive: true } as CoworkItem;
const waiting = { upToDate: false, draft: { fingerprint: 'f', findings: [], view: { steps: [] } } } as unknown as PlanState;
const tried = (status: 'passed' | 'failed'): PlanState => ({ ...waiting, tried: { status, current: true, required: true, blocksApproval: status === 'failed', summary: null, problems: ["'read' failed (TypeError)."], rounds: 1 } }) as PlanState;
const run = (over: Partial<PlanTryState>): PlanTryState => ({ tryId: 'r', status: 'success', done: true, summary: null, error: null, durationMs: 1, steps: [], problems: [], ...over }) as PlanTryState;
const idle = { running: false, phase: null, steps: [], summary: '', error: null };

describe('orbInsight', () => {
    it('after a test that passed: says so and leads to the result to approve', () => {
        const insight = orbInsight({ item, plan: tried('passed'), latest: null, done: { tryState: run({}) }, t });
        expect(insight.message).toBe('The test passed. Nothing was changed or sent. Look at the result and approve it.');
        expect(insight.primary).toEqual({ view: 'review', label: 'Review and approve' });
    });

    it('after a test that stopped: names the step in plain words, never the server sentence', () => {
        const steps = [{ id: 'read', title: 'Read the mail', status: 'error' }] as PlanTryState['steps'];
        const insight = orbInsight({ item, plan: tried('failed'), latest: null, done: { tryState: run({ status: 'error', error: 'x', steps }) }, t });
        expect(insight.message).toBe('The test stopped at “Read the mail”. Nothing was changed or sent.');
        expect(insight.message).not.toContain('TypeError');
        expect(insight.primary).toEqual({ view: 'steps', label: 'See what went wrong' });
    });

    it('takes the verdict of the server: a run without errors that the server failed is a failed test', () => {
        const insight = orbInsight({ item, plan: tried('failed'), latest: null, done: { tryState: run({}) }, t });
        expect(insight.message).toBe('The test stopped at a step. Nothing was changed or sent.');
    });

    it('says why the steps could not be made, and that a test could not start', () => {
        expect(orbInsight({ item, plan: waiting, latest: null, done: { making: { ...idle, error: 'Too many requests.' } }, t }).message)
            .toBe('I could not make the steps: Too many requests.');
        expect(orbInsight({ item, plan: waiting, latest: null, done: { tryError: new Error('Your budget is used up.') }, t }).message)
            .toBe('The test could not start: Your budget is used up.');
    });

    it('before the first test: the button starts the test, in the words of the line', () => {
        const need = { kind: 'first_test', itemId: 'w1', title: 'Weekly' } as NeedCardData;
        const insight = orbInsight({ item, plan: waiting, latest: null, need, t });
        expect(insight.message).toBe('Test it once before it starts.');
        expect(insight.primary).toEqual({ action: 'test', label: 'Test it once' });
    });

    it('a failed test known from before is said plainly, with the way to the details', () => {
        const need = { kind: 'fix', itemId: 'w1', title: 'Weekly', problem: 'failed' } as NeedCardData;
        const insight = orbInsight({ item, plan: tried('failed'), latest: null, need, t });
        expect(insight.message).toBe('The test stopped at a step. Nothing was changed or sent.');
        expect(insight.primary).toEqual({ view: 'steps', label: 'See what went wrong' });
    });
});
