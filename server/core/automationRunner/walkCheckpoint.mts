/**
 * A pause stores only graph coordinates and trigger timing in run_profile.
 * Step values remain in the run-step store, with its normal masking and
 * retention rules. A legacy pause has no checkpoint and keeps FIFO replay.
 */
type Slot = { cron: string | null; tz: string | null; scheduledFor: string | null };
export type SeedRow = { runId: string; stepId: string; attempts: number };
export type WalkCheckpoint = {
    v: 1;
    triggerId: string;
    boundary: string;
    completed: string[];
    pending: string[];
    arrived: string[];
    dead: string[];
    onlyStepId: string | null;
    fromStepId: string | null;
    untilStepId: string | null;
    liveStepIds: string[] | null;
    seedRows?: SeedRow[];
    parentRunId?: string | null;
    deferWaits: boolean;
    firedAt: string;
    schedule: Slot | null;
};

const ids = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string');
const optional = (v: unknown) => v === null || typeof v === 'string';
const instant = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));

function validSources(rows: SeedRow[] | undefined) {
    return rows === undefined || (Array.isArray(rows) && rows.every(r => r && typeof r.runId === 'string'
        && typeof r.stepId === 'string' && Number.isSafeInteger(r.attempts) && r.attempts >= 0));
}

function isCheckpoint(c: Partial<WalkCheckpoint>): c is WalkCheckpoint {
    return c.v === 1 && typeof c.deferWaits === 'boolean'
        && ids(c.completed) && ids(c.pending) && ids(c.arrived) && ids(c.dead)
        && optional(c.onlyStepId) && optional(c.fromStepId) && optional(c.untilStepId)
        && (c.liveStepIds === null || ids(c.liveStepIds)) && instant(c.firedAt)
        && validSlot(c.schedule) && validHistory(c);
}

function validHistory(c: Partial<WalkCheckpoint>) {
    return (c.parentRunId === undefined || optional(c.parentRunId)) && validSources(c.seedRows);
}

function validSlot(s: Slot | undefined | null) {
    return s === null || (!!s && optional(s.cron) && optional(s.tz) && (s.scheduledFor === null || instant(s.scheduledFor)));
}

/** A broken checkpoint must never silently become an unbounded live run. */
export function checkpointForResume(profile: unknown, boundary: string, triggerId: string | null | undefined): WalkCheckpoint | null {
    if (!profile || typeof profile !== 'object' || !('walk' in profile)) return null;
    const c = profile.walk as Partial<WalkCheckpoint> | null;
    if (!c || !isCheckpoint(c) || c.triggerId !== triggerId || c.boundary !== boundary) {
        throw new Error('This run cannot continue from that checkpoint. Start a new run.');
    }
    return c;
}
