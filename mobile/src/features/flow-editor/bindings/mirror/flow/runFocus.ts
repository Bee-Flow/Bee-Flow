// GENERATED from agent-hub/src/components/automation/Builder/flow/runFocus.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * "Where the run is" — the canvas banner.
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

import { skippedAction } from '@/shared/runs/mirror/stepStatus';
import { finalStepAttempts } from '../runs/stepAttempts';
import type { RunPhaseName } from '@/shared/runs/runPhase';
import type { RunRow } from '@/features/flow-editor/bindings/webTypes';

// Rows in these states have finished their work and count toward progress.
const DONE_STATES = new Set(['success', 'skipped', 'pinned', 'handled_error']);
// As in server/automation/runListRows.stepProgress, the trigger can be
// the step needing attention, but it is not one of the counted actions.
const NOT_COUNTED = new Set(['trigger', 'note', 'sticky', 'sticky_note', 'comment']);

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
    type?: string;
    [key: string]: unknown;
}

export interface FocusDefinition {
    trigger?: FocusStep | null;
    triggers?: FocusStep[];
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
    state: 'running' | 'error' | 'dry_done' | 'partial';
    startedAt: string | null;
    finishedAt?: string;
    awaitingForm: boolean;
    awaitingApproval: boolean;
    savedWait?: 'awaiting_time' | 'awaiting_callback';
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
    incomplete?: boolean;
    /** The current run takes precedence over rows retained from a previous leg. */
    phase?: RunPhaseName;
}

function liveGraph(definition: FocusDefinition | undefined) {
    const triggers = [definition?.trigger, ...(definition?.triggers || [])];
    const triggerIds = new Set(triggers.map(row => row?.id));
    const graph = new Map<string, FocusStep>();
    const actions = new Set<string>();
    for (const node of [...triggers, ...(definition?.steps || [])]) {
        if (!node?.id) continue;
        graph.set(node.id, node);
        if (!triggerIds.has(node.id) && !NOT_COUNTED.has(node.type || '')) actions.add(node.id);
    }
    return { graph, actions };
}

/** A resolved leg cannot keep a previous wait or an earlier red row active. */
function focusTarget(rows: FocusRow[], inFlight: boolean, phase?: RunPhaseName) {
    const find = (status: string) => rows.find(row => row.status === status);
    const failed = () => rows.findLast(row => row.status === 'error' || row.status === 'failed');
    switch (phase) {
        case 'done':
        case 'cancelled': return undefined;
        case 'running': return find('running');
        case 'paused_wait': return find('awaiting_time') || find('awaiting_callback');
        case 'paused_form': return find(AWAITING_FORM);
        case 'paused_approval': return find(AWAITING_APPROVAL);
        case 'failed': return failed();
        default: return inFlight ? find('running') : find('running') || find(AWAITING_FORM) || find(AWAITING_APPROVAL) || find('awaiting_time') || find('awaiting_callback') || failed();
    }
}

function describeTarget(target: FocusRow | undefined, graph: Map<string, FocusStep>) {
    const stepId = target?.stepId || null;
    const step = stepId ? graph.get(stepId) : null;
    // A missing label must not expose an internal step id.
    return { stepId, label: step?.label || step?.tool || '' };
}

function targetState(target: FocusRow | undefined): Pick<RunFocus, 'state' | 'finishedAt' | 'awaitingForm' | 'awaitingApproval' | 'savedWait' | 'pausedAt'> {
    const status = target?.status;
    const failed = status === 'error' || status === 'failed';
    const awaitingForm = status === AWAITING_FORM;
    const savedWait = status === 'awaiting_time' || status === 'awaiting_callback' ? status : undefined;
    const awaitingApproval = status === AWAITING_APPROVAL;
    return {
        state: failed ? 'error' : 'running',
        ...(failed && typeof target?.finishedAt === 'string' ? { finishedAt: target.finishedAt } : {}),
        awaitingForm, awaitingApproval,
        ...(savedWait ? { savedWait } : {}),
        pausedAt: awaitingForm || awaitingApproval || savedWait ? (target?.startedAt || null) : null,
    };
}

function isDone(phase: RunPhaseName | undefined, dryFinished: boolean) {
    return phase === 'done' || (dryFinished && !phase);
}

function firstMiss(rows: FocusRow[]) {
    const skipped = rows.filter(skippedAction);
    return skipped.find(s => !['synthetic_source', 'synthetic_input'].includes(s.skippedReason || '')) || skipped[0];
}

/** Returns null when there is nothing to show. */
export function computeRunFocus({ runSteps, runInFlight = false, definition, dryFinished = false, incomplete = false, phase }: RunFocusParams = {}): RunFocus | null {
    const { graph, actions } = liveGraph(definition);
    const visible = (runSteps || []).filter(row => row?.stepId && graph.has(row.stepId) && !row.parentStepId);
    const rows = finalStepAttempts(visible);
    const target = focusTarget(rows, runInFlight, phase);
    const done = rows.filter(row => row.stepId && actions.has(row.stepId) && DONE_STATES.has(row.status || '') && !skippedAction(row)).length;
    const total = actions.size;
    if (!target?.stepId && !runInFlight) {
        if (isDone(phase, dryFinished)) {
            const first = firstMiss(rows);
            if (first || incomplete) {
                return { ...describeTarget(first, graph), done, total, state: 'partial',
                    startedAt: earliestStart(visible), awaitingForm: false, awaitingApproval: false, pausedAt: null };
            }
        }
        if (!dryFinished || rows.length === 0) return null;
        return { stepId: null, label: '', done, total, state: 'dry_done', startedAt: null, awaitingForm: false, awaitingApproval: false, pausedAt: null };
    }
    return { ...describeTarget(target, graph), done, total, startedAt: earliestStart(visible), ...targetState(target) };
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

