/**
 * Contract readers for a task's fixed steps: GET /api/cowork/:id/plan (server usecases/coworkPlan.mts planStateOf,
 * with `draft.view` flattened into the draft) and its test (usecases/coworkPlanTry.mts tryStateOf).
 */

import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type { PlanDraft, PlanJobView, PlanPermissions, PlanState, PlanTried, PlanTryState } from '../model/planTypes';

const KINDS = ['fixed', 'ai', 'ask', 'deliver'] as const;
const EFFECTS = ['reads', 'writes', 'sends'] as const;

const readSteps = shapeListOf({
    id: field.str(''),
    type: field.str(''),
    kind: field.oneOf(KINDS, 'fixed'),
    title: field.str(''),
    effect: field.oneOf(EFFECTS, 'reads'),
    app: field.strOrNull,
    scriptNumber: field.optNum,
    depth: field.num(0),
    helper: field.bool(false),
});

const readPermissions = (raw: unknown): PlanPermissions => ({
    grants: shapeListOf({ app: field.str(''), effect: field.oneOf(EFFECTS, 'reads') })(pick(raw, 'grants')).filter((g) => g.app),
    sends: field.oneOf(['none', 'owner', 'others'] as const, 'none')(pick(raw, 'sends')),
});

function readRecipients(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [id, who] of Object.entries(raw)) if (typeof who === 'string') out[id] = who;
    return out;
}

const readDraft: (raw: unknown) => PlanDraft | null = nullable((raw) => {
    const view = pick(raw, 'view');
    return {
        steps: readSteps(pick(view, 'steps')).filter((s) => s.id),
        runOrder: field.strArray(pick(view, 'runOrder')),
        permissions: readPermissions(pick(raw, 'permissions')),
        findings: shapeListOf({ code: field.str(''), stepId: field.strOrNull, message: field.str('') })(pick(raw, 'findings')),
        fingerprint: field.str('')(pick(raw, 'fingerprint')),
        recipients: readRecipients(pick(raw, 'recipients')),
    };
});

const readTried: (raw: unknown) => PlanTried | null = nullable((raw) => {
    const summary = pick(raw, 'summary');
    return {
        status: field.oneOf(['running', 'passed', 'failed', 'untried'] as const, 'untried')(pick(raw, 'status')),
        tryId: field.strOrNull(pick(raw, 'tryId')),
        current: pick(raw, 'current') === true,
        required: pick(raw, 'required') === true,
        blocksApproval: pick(raw, 'blocksApproval') === true,
        summary:
            summary && typeof summary === 'object'
                ? {
                      reads: shapeListOf({ title: field.str(''), items: field.numOrNull })(pick(summary, 'reads')),
                      ai: field.num(0)(pick(summary, 'ai')),
                  }
                : null,
        problems: field.strArray(pick(raw, 'problems')),
        rounds: field.num(0)(pick(raw, 'rounds')),
    };
});

const readJob: (raw: unknown) => PlanJobView | null = nullable(
    shapeOf({
        kind: field.oneOf(['make', 'change'] as const, 'make'),
        status: field.oneOf(['running', 'done', 'failed', 'stopped'] as const, 'done'),
        phase: field.strOrNull,
        error: field.strOrNull,
        summary: field.strOrNull,
        stale: field.bool(false),
    }),
);

const readApproved = nullable((raw) => ({
    fingerprint: field.str('')(pick(raw, 'fingerprint')),
    approvedAt: field.strOrNull(pick(raw, 'approvedAt')),
    permissions: readPermissions(pick(raw, 'permissions')),
}));

const readTriedResult = nullable(shapeOf({ stepId: field.str(''), title: field.strOrNull, text: field.str('') }));

export function readPlanState(raw: unknown): PlanState {
    return {
        automationId: field.strOrNull(pick(raw, 'automationId')),
        draft: readDraft(pick(raw, 'draft')),
        approved: readApproved(pick(raw, 'approved')),
        upToDate: pick(raw, 'upToDate') === true,
        stepChanges: shapeListOf({ id: field.str(''), change: field.oneOf(['added', 'changed', 'removed'] as const, 'changed') })(pick(raw, 'stepChanges')),
        tried: readTried(pick(raw, 'tried')),
        stale: pick(raw, 'stale') === true,
        job: readJob(pick(raw, 'job')),
        triedResult: readTriedResult(pick(raw, 'triedResult')),
        activation: field.oneOfOrNull(['on', 'paused', 'choose_time'] as const)(pick(raw, 'activation')),
    };
}

export function readTryState(raw: unknown): PlanTryState {
    return {
        tryId: field.str('')(pick(raw, 'tryId')),
        status: field.str('')(pick(raw, 'status')),
        done: pick(raw, 'done') === true,
        error: field.strOrNull(pick(raw, 'error')),
        steps: shapeListOf({
            id: field.str(''),
            title: field.str(''),
            kind: field.oneOf(KINDS, 'fixed'),
            effect: field.oneOf(EFFECTS, 'reads'),
            status: field.str('pending'),
            held: field.bool(false),
            error: field.strOrNull,
            preview: field.strOrNull,
        })(pick(raw, 'steps')),
    };
}

/** POST …/plan/try answers the test's id (and the fingerprint of the steps it tries). */
export const readTryStart = (raw: unknown): { tryId: string } => ({ tryId: field.str('')(pick(raw, 'tryId')) });
