// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { MailReadCounts, PlanRunTrace, PlanTryStep } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { mailAdvice } from './mailAdvice';
import { elapsed, mailSummary, problemStepId, traceState } from './traceModel';

const t: TranslateFn = (key, fallback, vars) => typeof fallback === 'string'
    ? fallback.replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? '')) : key ?? '';
const run = { id: 'r', status: 'error', outcome: { kind: 'ai_failed', stepId: 'sum', sourceStepId: null } };
const search: MailReadCounts = { kind: 'messages', count: 0, checked: 3, failed: 0, skipped: 0, reauth: 0 };
const step: PlanTryStep = { id: 'sum', kind: 'ai', title: 'Summarise', effect: 'reads', status: 'success', depth: 0, durationMs: null, error: null, preview: null, held: false };
const trace = (...reads: MailReadCounts[]): PlanRunTrace => ({
    runId: run.id, planVersion: 2, recorded: true, done: true, durationMs: 2000,
    steps: [...reads.map((mail, i) => ({ ...step, id: String(i), mail })), step],
});

describe('run evidence', () => {
    it('matches the outcome when every transport status is successful and falls back to a real failed step', () => {
        expect(problemStepId(run, [step])).toBe('sum');
        expect(traceState(step, run, 'sum')).toBe('failed');
        expect(problemStepId(run, [{ id: 'read', status: 'error' }])).toBe('read');
        expect(problemStepId(run, [{ id: 'read', status: 'success' }])).toBeUndefined();
        expect(traceState(step, { ...run, outcome: { ...run.outcome, kind: 'incomplete' } }, 'sum')).toBe('incomplete');
    });

    it('distinguishes no search, an empty result and an incomplete search', () => {
        expect(traceState({ ...step, mail: search }, run)).toBe('done');
        expect(traceState({ ...step, mail: { ...search, checked: 0 } }, run)).toBe('skipped');
        expect(traceState({ ...step, mail: { ...search, checked: 0, failed: 1 } }, run)).toBe('partial');
        expect(traceState({ ...step, status: 'not_reached' }, run)).toBe('missed');
        expect(traceState({ ...step, status: 'future_state' }, run)).toBe('unknown');
        expect(mailSummary({ ...search, count: 5, failed: 2, skipped: 1 }, t)).toBe('Folders checked: 3 · Messages found: 5 · Failed checks: 2 · Not checked: 1');
    });

    it('formats duration only when it is known', () => {
        expect([null, -1, NaN, 0, 149, 1000, 24999].map(elapsed)).toEqual(['', '', '', '0 ms', '149 ms', '1 s', '25 s']);
    });
});

describe('mail advice', () => {
    it('separates missing accounts, authentication, selection, empty searches and partial results', () => {
        const advice = (...reads: MailReadCounts[]) => mailAdvice(run, trace(...reads), t)?.title;
        const accounts = { ...search, kind: 'accounts' as const, count: 3 };
        const empty = { ...search, checked: 0 };
        expect(advice({ ...accounts, count: 0 }, empty)).toBe('Nextcloud returned no mail accounts');
        expect(advice({ ...accounts, reauth: 1 }, empty)).toBe('Mail needs a new sign-in');
        expect(advice(accounts, empty)).toBe('No folders checked');
        expect(advice(accounts, search)).toBe('No messages found');
        expect(advice(accounts, { ...search, failed: 1 })).toBe('Some mail checks were not completed');
        expect(advice(accounts, { ...search, skipped: 2 })).toBe('Some mail checks were not completed');
        expect(advice({ ...search, count: 3 }, { ...empty, kind: 'read' })).toBe('Messages found, none read');
        expect(advice({ ...search, count: 3 }, { ...search, count: 3, kind: 'read' })).toBe('Bee read mail but the AI step failed');
    });

    it('does not infer a mail problem from unrelated, contradictory or unfinished evidence', () => {
        const checks = trace(search);
        expect(mailAdvice({ ...run, outcome: null }, checks, t)).toBeUndefined();
        expect(mailAdvice(run, { ...checks, runId: 'older' }, t)).toBeUndefined();
        expect(mailAdvice(run, { ...checks, done: false }, t)).toBeUndefined();
        expect(mailAdvice(run, { ...checks, steps: [...checks.steps].reverse() }, t)).toBeUndefined();
        expect(mailAdvice(run, trace(search, search), t)).toBeUndefined();
        expect(mailAdvice(run, trace(search, { ...search, kind: 'read', count: 2 }), t)).toBeUndefined();
    });
});
