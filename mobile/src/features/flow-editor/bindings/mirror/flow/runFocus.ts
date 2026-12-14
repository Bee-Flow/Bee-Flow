// GENERATED from agent-hub/src/components/automation/Builder/flow/runFocus.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * "Where the run is" — the top-centre canvas banner.
 *
 * A status border and a pulsing node say "something is happening"; they don't
 * say WHAT, or WHERE, and on a flow bigger than the viewport the active node is
 * often off-screen entirely. This names the step, counts the progress, and
 * offers to jump to it.
 *
 * BFSF-364 — extracted out of DiagramPane so the reconciliation below can be
 * tested. It used to read the last run's rows and the CURRENT graph as if they
 * described the same thing, and they do not: `runSteps` is a snapshot of a run
 * that already finished, while `definition` is whatever the author has on the
 * canvas right now. Delete the node that failed and the two disagree —
 *
 *   • `failed` still found the deleted step's row, so the banner kept claiming
 *     "Run failed at …" for a node that is no longer on the canvas, and only a
 *     hard refresh (which drops runSteps) sometimes cleared it;
 *   • `label` looked the step up in the definition, missed, and fell back to
 *     the raw id — hence the reported "Run failed at act_8de46880", an internal
 *     id shown to a user;
 *   • `done` counted rows (including the deleted node's) while `total` counted
 *     live graph nodes, which is how a 6-node flow reported "7/6".
 *
 * The rule: the banner may only ever talk about steps that exist on the canvas
 * right now. Reconciling the rows against the live graph fixes all three at
 * once, and makes `done > total` unrepresentable rather than merely unlikely.
 */

import type { RunRow } from '@/features/flow-editor/bindings/webTypes';

// Rows in these states have finished their work and count toward progress.
const DONE_STATES = ['success', 'skipped', 'pinned'];

// A run parked on a form page. Its own status, not the run's: the row is what
// the banner is pointing at, and it is what makes "Open the form" honest.
const AWAITING_FORM = 'awaiting_form';
// A run parked on an approval: somebody has to decide before anything moves.
const AWAITING_APPROVAL = 'awaiting_approval';

// The nodes that exist on the canvas right now, trigger first — the order the
// banner counts in.
interface FocusStep {
    id?: string;
    label?: string;
    tool?: string;
    [key: string]: unknown;
}

export interface FocusDefinition {
    trigger?: FocusStep | null;
    steps?: FocusStep[];
    [key: string]: unknown;
}

interface FocusRow extends RunRow {
    startedAt?: string;
}

export interface RunFocus {
    stepId: string | null;
    label: string;
    done: number;
    total: number;
    /** 'dry_done': a dry run that finished without a failure. Nothing was sent, and the banner says so. */
    state: 'running' | 'error' | 'dry_done';
    startedAt: string | null;
    finishedAt?: string;
    awaitingForm: boolean;
    awaitingApproval: boolean;
    /** When the step the run waits on began: the banner's clock stops there. Null while nothing waits. */
    pausedAt: string | null;
}

interface RunFocusParams {
    /** Rows from the last/current run ({stepId, status}). */
    runSteps?: FocusRow[];
    /** A run is currently executing. */
    runInFlight?: boolean;
    /** The graph as it is on the canvas NOW. */
    definition?: FocusDefinition;
    /** The run these rows belong to is a dry run that has finished (build/runIdentity.ts). */
    dryFinished?: boolean;
}

function liveGraph(definition: FocusDefinition | undefined): FocusStep[] {
    return [definition?.trigger, ...(definition?.steps || [])].filter(Boolean) as FocusStep[];
}

function labelOf(step: FocusStep | null | undefined, stepId: string | null): string {
    if (!step) return stepId || '';
    return step.label || step.tool || stepId || '';
}

/** Returns null when there is nothing to show. */
export function computeRunFocus({ runSteps, runInFlight = false, definition, dryFinished = false }: RunFocusParams = {}): RunFocus | null {
    const graph = liveGraph(definition);
    const liveIds = new Set(graph.map((s: FocusStep) => s.id).filter(Boolean));

    // BFSF-364: a row whose step has been deleted describes a graph that no
    // longer exists. Drop it before anything is derived from it — every field
    // below (target, label, done) read stale rows otherwise.
    const rows = (runSteps || []).filter((s: FocusRow) => s?.stepId && liveIds.has(s.stepId));

    const running = rows.find((s: FocusRow) => s.status === 'running');
    const failed = rows.find((s: FocusRow) => s.status === 'error');
    // A run parked on a form or a decision IS the run, and it is the state an
    // author most wants a way out of — so it names the banner when nothing is
    // executing. While the run executes again (a decision was just given, the
    // page just answered), the row that still says "waiting" is history.
    const waiting = runInFlight ? undefined : rows.find((s: FocusRow) => s.status === AWAITING_FORM);
    const deciding = runInFlight ? undefined : rows.find((s: FocusRow) => s.status === AWAITING_APPROVAL);
    const parked = waiting || deciding;
    const target = running || parked || (runInFlight ? null : failed);
    const done = rows.filter((s: FocusRow) => DONE_STATES.includes(s.status as string)).length;
    if (!target?.stepId && !runInFlight) {
        // A finished dry run looks like a finished run on the canvas. It names
        // no step and counts no time: it only says that nothing left the building.
        if (!dryFinished || rows.length === 0) return null;
        return { stepId: null, label: '', done, total: graph.length, state: 'dry_done', startedAt: null, awaitingForm: false, awaitingApproval: false, pausedAt: null };
    }
    const stepId = target?.stepId || null;
    const step = stepId ? graph.find((s: FocusStep) => s.id === stepId) : null;

    return {
        stepId,
        // `step` is now guaranteed present whenever stepId is — the id came out
        // of liveIds — so the raw-id fallback is defence only, never the path a
        // user sees.
        label: labelOf(step, stepId),
        done,
        total: graph.length,
        state: running || parked ? 'running' : (failed ? 'error' : 'running'),
        // When the RUN began — the earliest row's start, not this step's, so
        // the banner's clock answers "how long has this been going" (design
        // 1d, "12m 33s"). Null when no row carries one; the clock then simply
        // does not render rather than counting from the epoch.
        startedAt: earliestStart(rows),
        ...(typeof failed?.finishedAt === 'string' && target === failed ? { finishedAt: failed.finishedAt } : {}),
        // About THE STEP THE BANNER NAMES, not about the run as a whole: with
        // something executing, "Open the form" would point at a pause the run
        // has already moved past.
        awaitingForm: !!target && target === waiting,
        awaitingApproval: !!target && target === deciding,
        pausedAt: target && target === parked ? (target.startedAt || null) : null,
    };
}

function earliestStart(rows: FocusRow[]): string | null {
    let best: number | null = null;
    for (const r of rows) {
        const t = Date.parse(r?.startedAt || '');
        if (!Number.isFinite(t)) continue;
        if (best == null || t < best) best = t;
    }
    return best == null ? null : new Date(best).toISOString();
}

// formatElapsed lives in shared/builder now (the App Studio banner uses it too).
export { formatElapsed } from './formatElapsed';

