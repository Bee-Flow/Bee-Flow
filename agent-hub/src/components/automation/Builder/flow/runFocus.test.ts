// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { computeRunFocus, formatElapsed } from './runFocus';
import { stub } from '@/test/mocks';

/**
 * BFSF-364 regression — "stale 'Run failed' error from deleted node persists
 * and blocks re-run".
 *
 * The report, verbatim: a banner reading "Run failed at act_8de46880 7/6" on a
 * workflow that has six nodes. Three separate tells in that one string:
 *   • it names a step the author deleted;
 *   • it prints a raw internal id, because the label lookup missed;
 *   • it counts 7 done out of 6, because `done` came from the old run's rows
 *     while `total` came from the current graph.
 *
 * All three are the same root cause — run rows outliving the nodes they
 * describe — so they are pinned together here.
 *
 * Scope note: the ticket's second half (pinned upstream data seemingly ignored
 * by "Run the flow up to here") is a separate execution-path concern and is NOT
 * covered by this file.
 *
 * Run: cd agent-hub && npx vitest run src/components/admin/AITasksDesigner/Builder/flow/runFocus.test.js
 */

// A six-node flow: one trigger + five steps, exactly the reporter's shape.
const definition = {
    trigger: { id: 'trg_1', label: 'When email arrives' },
    steps: [
        { id: 'act_1', label: 'Fetch' },
        { id: 'act_2', label: 'Filter' },
        { id: 'act_3', label: 'Summarise' },
        { id: 'act_4', label: 'Notify' },
        { id: 'act_5', label: 'Archive' },
    ],
};

const rowsForWholeFlow = [
    { stepId: 'trg_1', status: 'success' },
    { stepId: 'act_1', status: 'success' },
    { stepId: 'act_2', status: 'success' },
    { stepId: 'act_3', status: 'success' },
    { stepId: 'act_4', status: 'success' },
    { stepId: 'act_5', status: 'success' },
];

describe('computeRunFocus — reconciling a finished run against the live graph', () => {
    it('drops the banner when the step that failed has been deleted', () => {
        // The reporter's exact move: the 7th node errored, they deleted it.
        const runSteps = [...rowsForWholeFlow, { stepId: 'act_8de46880', status: 'error' }];
        expect(computeRunFocus({ runSteps, runInFlight: false, definition })).toBeNull();
    });

    it('never reports more done than the graph has nodes', () => {
        // "7/6" — done counted a deleted node's row, total counted live nodes.
        const runSteps = [...rowsForWholeFlow, { stepId: 'act_8de46880', status: 'success' }];
        const focus = computeRunFocus({ runSteps, runInFlight: true, definition });
        expect(focus!.total).toBe(5);
        expect(focus!.done).toBe(5);
        expect(focus!.done).toBeLessThanOrEqual(focus!.total);
    });

    it('never shows a raw internal id in place of a label', () => {
        const runSteps = [{ stepId: 'act_8de46880', status: 'error' }];
        // Not in flight: the only row is a ghost, so there is nothing to show.
        expect(computeRunFocus({ runSteps, runInFlight: false, definition })).toBeNull();
        // In flight: the banner may exist, but it must not name the ghost.
        const focus = computeRunFocus({ runSteps, runInFlight: true, definition });
        expect(focus!.label).not.toContain('act_8de46880');
        expect(focus!.stepId).toBeNull();
    });

    it('clears a stale error without needing a hard refresh', () => {
        // Same runSteps object either side — only the graph changed, which is
        // all a delete does. The banner must react to that alone.
        const runSteps = [
            { stepId: 'trg_1', status: 'success' },
            { stepId: 'act_9', status: 'error' },
        ];
        const withNode = { trigger: definition.trigger, steps: [{ id: 'act_9', label: 'Broken' }] };
        expect(computeRunFocus({ runSteps, definition: withNode })!.state).toBe('error');

        const afterDelete = { trigger: definition.trigger, steps: [] };
        expect(computeRunFocus({ runSteps, definition: afterDelete })).toBeNull();
    });

    it('still reports a genuine failure on a step that is still on the canvas', () => {
        const runSteps = [
            { stepId: 'trg_1', status: 'success' },
            { stepId: 'act_1', status: 'success' },
            { stepId: 'act_2', status: 'error' },
        ];
        const focus = computeRunFocus({ runSteps, runInFlight: false, definition });
        expect(focus).toMatchObject({ stepId: 'act_2', label: 'Filter', state: 'error', done: 1, total: 5 });
    });

    it('prefers the running step over an earlier failure, and counts pinned/skipped as done', () => {
        const runSteps = [
            { stepId: 'trg_1', status: 'pinned' },
            { stepId: 'act_1', status: 'skipped' },
            { stepId: 'act_2', status: 'error' },
            { stepId: 'act_3', status: 'running' },
        ];
        const focus = computeRunFocus({ runSteps, runInFlight: true, definition });
        expect(focus).toMatchObject({ stepId: 'act_3', label: 'Summarise', state: 'running', done: 1 });
    });

    it('falls back to the tool name when a step carries no label', () => {
        const def = { trigger: null, steps: [{ id: 'act_x', tool: 'gmail_search' }] };
        const focus = computeRunFocus({ runSteps: [{ stepId: 'act_x', status: 'error' }], definition: def });
        expect(focus!.label).toBe('gmail_search');
    });

    it('shows a bare Running banner while a run is in flight but has no rows yet', () => {
        const focus = computeRunFocus({ runSteps: [], runInFlight: true, definition });
        expect(focus).toMatchObject({ stepId: null, label: '', done: 0, total: 5, state: 'running' });
    });

    it('counts final attempts only, including handled errors, without triggers, notes or nested rows', () => {
        const def = { ...definition, steps: [...definition.steps, { id: 'info', type: 'note' }], triggers: [{ id: 'second' }] };
        const runSteps = [
            { stepId: 'second', status: 'success' }, { stepId: 'info', status: 'success' },
            { stepId: 'act_1', status: 'handled_error', attempts: 2 }, { stepId: 'act_1', status: 'error', attempts: 1 },
            { stepId: 'act_2', status: 'pinned' }, { stepId: 'act_2', status: 'pinned' },
            { stepId: 'act_3', status: 'error', parentStepId: 'for_each' }, { stepId: 'act_4', status: 'error' },
        ];
        expect(computeRunFocus({ definition: def, runSteps })).toMatchObject({ done: 2, total: 5, stepId: 'act_4' });
        expect(computeRunFocus({ definition: def, runSteps: [{ stepId: 'second', status: 'error' }] }))
            .toMatchObject({ stepId: 'second', label: '', done: 0, total: 5 });
    });

    it('does not call a successful, cancelled or still-running run a failure because of a stale row', () => {
        const runSteps = [{ stepId: 'act_1', status: 'error' }];
        for (const phase of ['done', 'cancelled'] as const) {
            expect(computeRunFocus({ definition, runSteps, phase })).toBeNull();
        }
        expect(computeRunFocus({ definition, runSteps, runInFlight: true })).toMatchObject({ state: 'running', stepId: null });
    });

    it('shows nothing at rest, and survives missing inputs', () => {
        expect(computeRunFocus({ runSteps: [], runInFlight: false, definition })).toBeNull();
        expect(computeRunFocus({})).toBeNull();
        expect(computeRunFocus()).toBeNull();
        expect(computeRunFocus({ runSteps: [{ status: 'error' }], definition })).toBeNull();
    });

    it('ignores rows for a graph that has not loaded yet rather than inventing a failure', () => {
        const runSteps = [{ stepId: 'act_1', status: 'error' }];
        expect(computeRunFocus(stub<Parameters<typeof computeRunFocus>[0]>({ runSteps, definition: null }))).toBeNull();
        expect(computeRunFocus({ runSteps, definition: { steps: [] } })).toBeNull();
    });
});

/**
 * The run banner's second line (design 1d): "…wacht op formulier · 12m 33s"
 * plus a way straight to that form.
 */
describe('a run parked on a form, and how long it has been going', () => {
    const DEF = { trigger: { id: 't1' }, steps: [{ id: 'a1', label: 'Ask the client' }, { id: 'a2' }] };

    it('names the waiting step and says so, even with nothing executing', () => {
        const focus = computeRunFocus({
            definition: DEF,
            runSteps: [
                { stepId: 't1', status: 'success', startedAt: '2026-09-04T10:00:00.000Z' },
                { stepId: 'a1', status: 'awaiting_form', startedAt: '2026-09-04T10:00:05.000Z' },
            ],
        });
        expect(focus!.awaitingForm).toBe(true);
        expect(focus!.stepId).toBe('a1');
        expect(focus!.label).toBe('Ask the client');
        // A pause is not a failure — the banner stays in its live tone.
        expect(focus!.state).toBe('running');
    });

    it('starts the clock at the EARLIEST row, not at the step it is pointing at', () => {
        const focus = computeRunFocus({
            definition: DEF,
            runSteps: [
                { stepId: 'a1', status: 'awaiting_form', startedAt: '2026-09-04T10:12:33.000Z' },
                { stepId: 't1', status: 'success', startedAt: '2026-09-04T10:00:00.000Z' },
            ],
        });
        expect(focus!.startedAt).toBe('2026-09-04T10:00:00.000Z');
        expect(formatElapsed(focus!.startedAt, Date.parse('2026-09-04T10:12:33.000Z'))).toBe('12m 33s');
    });

    it('says nothing about time it cannot know', () => {
        const focus = computeRunFocus({ definition: DEF, runSteps: [{ stepId: 'a1', status: 'running' }] });
        expect(focus!.startedAt).toBeNull();
        expect(focus!.awaitingForm).toBe(false);
        expect(formatElapsed(null)).toBeNull();
        expect(formatElapsed('not a date')).toBeNull();
    });

    it('formats seconds, minutes and hours the way the design writes them', () => {
        const t0 = Date.parse('2026-09-04T10:00:00.000Z');
        expect(formatElapsed('2026-09-04T10:00:00.000Z', t0 + 9_000)).toBe('9s');
        expect(formatElapsed('2026-09-04T10:00:00.000Z', t0 + 61_000)).toBe('1m 1s');
        expect(formatElapsed('2026-09-04T10:00:00.000Z', t0 + 3_723_000)).toBe('1h 2m');
        // A clock that ran backwards (a client behind the server) reads 0s.
        expect(formatElapsed('2026-09-04T10:00:00.000Z', t0 - 5_000)).toBe('0s');
    });

    it('a running step still beats a waiting one — that is where the run IS', () => {
        const focus = computeRunFocus({
            definition: DEF,
            runSteps: [
                { stepId: 'a1', status: 'awaiting_form' },
                { stepId: 'a2', status: 'running' },
            ],
        });
        expect(focus!.stepId).toBe('a2');
        expect(focus!.awaitingForm).toBe(false);
    });

    describe('a finished dry run', () => {
        const settled = [{ stepId: 't1', status: 'success' }, { stepId: 'a1', status: 'success' }, { stepId: 'a2', status: 'skipped' }];

        it('is a notice of its own: no step, no clock, nothing waiting', () => {
            const focus = computeRunFocus({ definition: DEF, runSteps: settled, dryFinished: true });
            expect(focus).toMatchObject({ state: 'dry_done', stepId: null, label: '', startedAt: null, awaitingForm: false, awaitingApproval: false });
            expect(focus!.done).toBe(2);
        });

        it('says nothing for a finished run that was not a dry run', () => {
            expect(computeRunFocus({ definition: DEF, runSteps: settled })).toBeNull();
            expect(computeRunFocus({ definition: DEF, runSteps: settled, dryFinished: false })).toBeNull();
        });

        it('says nothing without rows on the canvas to talk about', () => {
            expect(computeRunFocus({ definition: DEF, runSteps: [], dryFinished: true })).toBeNull();
            expect(computeRunFocus({ definition: DEF, runSteps: [{ stepId: 'gone', status: 'success' }], dryFinished: true })).toBeNull();
        });

        it('a failure, a wait and a run in flight keep their own banner', () => {
            expect(computeRunFocus({ definition: DEF, runSteps: [{ stepId: 'a1', status: 'error' }], dryFinished: true })!.state).toBe('error');
            expect(computeRunFocus({ definition: DEF, runSteps: [{ stepId: 'a1', status: 'awaiting_form' }], dryFinished: true })!.awaitingForm).toBe(true);
            expect(computeRunFocus({ definition: DEF, runSteps: settled, runInFlight: true, dryFinished: true })!.state).toBe('running');
        });
    });
});

it('centres a completed dry run on the missing input and excludes a disabled action from warnings', () => {
    const definition = { steps: [{ id: 'one', label: 'Select' }, { id: 'two', label: 'Review' }] };
    const one = { stepId: 'one', status: 'skipped', skippedReason: 'arrayref_unresolved' };
    const two = { stepId: 'two', status: 'skipped', skippedReason: 'disabled' };
    const base = { phase: 'done' as const, dryFinished: true, definition };
    expect(computeRunFocus({ ...base, runSteps: [one, two] })).toMatchObject({ state: 'partial', stepId: 'one', done: 1, total: 2 });
    expect(computeRunFocus({ ...base, runSteps: [two] })).toMatchObject({ state: 'dry_done' });
    expect(computeRunFocus({ ...base, runSteps: [two], incomplete: true })).toMatchObject({ state: 'partial', stepId: null });
});
