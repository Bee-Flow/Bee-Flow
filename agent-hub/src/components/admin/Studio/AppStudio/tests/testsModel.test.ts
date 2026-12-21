import { describe, expect, it } from 'vitest';
import { tParams } from '@/test/i18n';
import type { TranslateFn } from '@/hooks/useTranslation';
import { runBody } from './testsApi';
import type { TestOutcome, TestSummary } from './testsApi';
import { askAiText, coverageWord, currentOutcomes, dotOf, indexOutcomes, metaLine, newSpec, outcomeLines, pillOf, readSpec, shownStatus, specText, statusWord } from './testsModel';

const t = tParams as unknown as TranslateFn;

const TEST = (over: Partial<TestSummary> = {}): TestSummary => ({
    id: 't1', kind: 'action', target: { actionId: 'act_send' }, label: 'Action act_send', name: 'sends the offer',
    status: 'passed', revision: 2, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed',
    lastRunAt: null, lastRunId: null, ...over,
});

describe('testsModel', () => {
    it('gives every status a pill colour and its own word: an error is red, a round cut short is never green', () => {
        expect(pillOf('passed')).toBe('done');
        expect(pillOf('failed')).toBe('failed');
        expect(pillOf('error')).toBe('failed');
        expect(pillOf('infra')).toBe('waiting');
        expect(pillOf('not_run')).toBe('draft');
        expect(statusWord('infra', t)).toBe('Not run to the end');
        expect(statusWord('not_run', t)).toBe('Not run');
    });

    it('says what a test counts for: a characterisation is current behaviour, not confirmed', () => {
        expect(coverageWord('characterisation', t)).toBe('Current behaviour, not confirmed');
        expect(coverageWord('smoke', t)).toBe('Smoke test: only checks that it runs');
        expect(metaLine(TEST({ coverage: 'confirmed' }), t)).toBe('Action act_send · Revision 2 · Confirmed');
    });

    it('the dot is red on a failure or an error, green only when every test passed, hollow otherwise, absent without tests', () => {
        expect(dotOf([])).toBeNull();
        expect(dotOf(undefined)).toBeNull();
        expect(dotOf([TEST(), TEST({ id: 't2', status: 'error' })])).toBe('failed');
        expect(dotOf([TEST(), TEST({ id: 't2' })])).toBe('passed');
        expect(dotOf([TEST(), TEST({ id: 't2', status: 'infra' })])).toBe('unknown');
        expect(dotOf([TEST({ status: 'not_run' })])).toBe('unknown');
    });

    it('a new test starts from the run ending well, and the form reads its JSON back or says it is not JSON', () => {
        expect(readSpec(specText(newSpec()))).toEqual({ spec: { scope: {}, mock: {}, expect: [{ path: 'ok', op: 'is', value: true }] } });
        expect(readSpec('{ nope')).toEqual({ error: 'invalid_json' });
        expect(readSpec('[1]')).toEqual({ error: 'invalid_json' });
        expect(readSpec('null')).toEqual({ error: 'invalid_json' });
    });

    it('a round\'s outcomes are found by test id, and a row shows this session\'s outcome over the stored status', () => {
        const outcome: TestOutcome = { id: 't1', name: 'sends the offer', status: 'failed', failures: [] };
        const byId = indexOutcomes([outcome]);
        expect(byId.t1).toBe(outcome);
        expect(shownStatus(TEST(), byId)).toBe('failed');
        expect(shownStatus(TEST({ id: 't9' }), byId)).toBe('passed');
    });

    it('hides cached results after a release, revision or run changes', () => {
        const run = { id: 't1', name: 'sends', status: 'passed' as const, failures: [], revision: 2, runId: 'run-1' };
        const cache = indexOutcomes([run], 'version-1');
        const list = { tests: [TEST()], releaseId: 'version-1', coverage: { actions: { total: 1, covered: 1, uncovered: [] } } };
        expect(currentOutcomes(list, cache)).toEqual(cache);
        expect(currentOutcomes({ ...list, releaseId: 'version-2' }, cache)).toEqual({});
        for (const test of [TEST({ revision: 3 }), TEST({ stale: true }), TEST({ lastRunId: 'run-2' })]) {
            expect(currentOutcomes({ ...list, tests: [test] }, cache)).toEqual({});
        }
    });

    it('a failed run lists the error, the hint, then every failed check in words, never as a path and an operator; a pass lists nothing', () => {
        expect(outcomeLines({ id: 't1', name: 'x', status: 'passed', failures: [] }, t)).toEqual([]);
        expect(outcomeLines({
            id: 't1', name: 'x', status: 'error', error: 'A step is not answered.', code: 'needs_mock', _fixHint: 'Give the step its answer in mock.',
            failures: [
                { path: 'wouldWrite.count', op: 'eq', expected: 2, actual: 1 }, { path: 'vars.total', op: 'isEmpty', actual: 2 },
                { path: 'sent.count', reason: 'nothing was sent' }, { path: 'vars.saved', op: 'eq', expected: false, actual: true },
            ],
        }, t)).toEqual([
            'A step is not answered.',
            'Give the step its answer in mock.',
            'Simulated data changes · expected 2, got 1.',
            'The variable total is 2; the test expects: is empty.',
            'Mail it would send (count): nothing was sent',
            'The variable saved · expected No, got Yes.',
        ]);
    });

    it('a reason the server sends as a key is said through that key, with the step by its number', () => {
        const nl = ((key: string, fallback?: unknown, values?: Record<string, unknown>) => (key === 'studio_tests.reason_stopped_step'
            ? `de run stopte bij stap ${String(values?.n)}: ${String(values?.error)}`
            : String(fallback ?? '').replace(/\{(\w+)\}/g, (_m, k: string) => String(values?.[k] ?? '')))) as unknown as TranslateFn;
        const failures = [{ path: 'ok', op: 'is', expected: true, actual: false, reason: 'the run stopped: steps[0] failed: boom', reasonMsg: { key: 'studio_tests.reason_stopped_step', values: { n: 1, error: 'boom' } } }];
        expect(outcomeLines({ id: 't1', name: 'x', status: 'failed', failures }, nl)).toEqual(['The run ends without an error: de run stopte bij stap 1: boom']);
    });

    it('"Bewerken" drafts a sentence about the test, in the person\'s language, that the person finishes', () => {
        expect(askAiText(TEST(), t)).toBe('Change the test “sends the offer” (Action act_send): ');
        const dutch = ((key: string, fallback: string, v: Record<string, string>) => (key === 'studio_tests.ask_ai_draft' ? `Wijzig de test “${v.name}” (${v.about}):` : fallback)) as unknown as TranslateFn;
        expect(askAiText(TEST(), dutch, 'De knop “Snel ticket”')).toBe('Wijzig de test “sends the offer” (De knop “Snel ticket”): ');
    });

    it('"Run all" runs every test of the app, not only those a change touches', () => {
        expect(runBody()).toEqual({ tier: 'full' });
        expect(runBody(['t1'])).toEqual({ tier: 'full', only: ['t1'] });
    });
});

describe('the lines of a red component test', () => {
    it('name the prop and what it shows in words, never a path (the reason comes from its key in the session language)', () => {
        const t = tParams as unknown as TranslateFn;
        const outcome = {
            id: 't', name: 'x', status: 'failed', failures: [
                { path: 'values.titel', op: 'fits', pass: false, actual: null, reason: 'The component has no prop "titel" (any more).', reasonMsg: { key: 'studio_tests.component_prop_gone', values: { prop: 'titel', declared: 'kop' } } },
                { path: 'text', op: 'contains', pass: false, actual: '', expected: 'Week 12' },
            ],
        } as unknown as TestOutcome;
        expect(outcomeLines(outcome, t)).toEqual([
            'The value of titel: The component has no prop "titel" (any more).',
            'The text it shows is ; the test expects: contains Week 12.',
        ]);
    });
});

describe('the lines of a screen test failure', () => {
    it('say what is wrong in a sentence, never the path of the check', () => {
        const out = { id: 't', name: 'n', status: 'failed', failures: [
            { path: 'reach.cmp_x1.act_y2', op: 'eq', reason: 'The role may run it.', reasonMsg: { key: 'studio_tests.reach_button_lost', values: { role: 'clerk', button: 'Approve', action: 'Approve' } } },
            { path: 'dom.text', op: 'contains', expected: 'Hi', actual: 'Bye' },
        ] } as unknown as TestOutcome;
        const lines = outcomeLines(out, t);
        expect(lines[0]).not.toContain('cmp_x1');
        expect(lines[0]).not.toContain('reach.');
        expect(lines[1]).toContain('The text of the page');
    });
});
