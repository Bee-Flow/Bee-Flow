import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import type { DryRun } from '../builderStream';
import type { AutomationBuilderState } from './types';
import { RefusedError } from '../../api/mutate';
import { logger } from '../../utils/logger';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { deepEqual } from '@/utils/deepEqual';
import { apiRequest } from '@/api/typedRequest';
import { editorStepRows } from '@/api/dryRun';

/**
 * The builder's run tracker, and the only writer of `state.dryRun`.
 *
 * Every run the builder shows is followed by the id the SERVER gave it: the
 * 202 { runId } of a start sent with respond 'created', the AI builder's
 * `dryrun_started`, or my newest run found again after a reload. Nothing
 * guesses which run of the automation is "the" active one, so another run of
 * the same automation (a schedule, a webhook, someone else's test) never shows
 * as this one.
 *
 * While the run goes, the tracker reads GET /runs/:id (its status; on a
 * journey the status of the leg that ran last) and GET /runs/:id/steps (the
 * rows, every leg merged) every 750 ms. It settles on the first paused or
 * terminal phase: the run row replaces the 'running' stub, so a stub cannot
 * stay 'running' when a request or a stream ends early. A paused run is then
 * read every 10 s, so an answer given elsewhere (the overlay, the inbox) puts
 * the canvas back on the running journey; a terminal one stops the loop.
 *
 * The loop runs on timers started by follow(), not in an effect: it keeps
 * going whichever tab is shown, and stops on stop(), on the next follow() and
 * when the builder unmounts.
 *
 * `phaseOf` is runPhase (components/automation/Builder/runs/runPhase.ts),
 * handed in so this hooks/ module does not import from components/.
 */

type FollowKind = 'full' | 'partial' | 'journey';
type StepRows = AutomationBuilderState['steps'];
type SetState = Dispatch<SetStateAction<AutomationBuilderState>>;

/** The part of runPhase() the tracker reads. */
interface FollowedPhase { phase: string; terminal: boolean }
export type PhaseOf = (run: DryRun | null | undefined) => FollowedPhase;
/** Reads a run's step rows into state; `merge` keeps the rows of steps the answer does not carry. */
export type PollRows = (runId: string, opts?: { merge?: boolean; signal?: AbortSignal }) => Promise<unknown>;

/** The run where it first paused or ended, with the rows read at that moment. */
export interface SettledRun { run: DryRun; steps: StepRows }

interface FollowOptions {
    /** 'full' starts on a clean canvas; 'partial' (Execute step) and 'journey' merge into the rows on screen. */
    kind?: FollowKind;
    testMode?: 'dry' | 'live';
    startedAt?: number | string | null;
}

export const FOLLOW_RUNNING_MS = 750;
export const FOLLOW_PAUSED_MS = 10_000;
const REQUEST_TIMEOUT_MS = 20_000;
const FOLLOW_FAILURE_WINDOW_MS = 180_000;
const ROW_RETRIES = 2;
export const LOST_RUN_MESSAGE = 'Lost track of the run. Open Runs to see how it ended.';

interface Following {
    id: string;
    kind: FollowKind;
    token: number;
    failures: number;
    failedAt: number | null;
    rowFailures: number;
    snapshot: string | null;
    request?: AbortController;
    settled: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    resolve: (settled: SettledRun | null) => void;
}

type RunRead = { kind: 'ok'; run: DryRun } | { kind: 'gone' } | { kind: 'failed' };

// Two consecutive form pages or approvals can have the very same status.
// Refresh their rows when the current leg, step or data visibility changes.
function snapshotKey(run: DryRun) {
    return JSON.stringify([run.status, run.journeyRunId, run.awaitingStepId, run.dataHidden, run.canAct, run.canStart]);
}

function missingOrRevoked(err: unknown): null {
    if (unavailable(err)) throw err;
    return null;
}

function unavailable(err: unknown) {
    return err instanceof RefusedError && [401, 403, 404].includes(err.status);
}

/** No payload or summary in a running stub. Keep changes to actual timing and permissions. */
function runningSnapshot(id: string, run: DryRun, previous: DryRun | null) {
    const same = previous?.id === id ? previous : null;
    return {
        id, status: 'running', startedAt: run.startedAt ?? same?.startedAt ?? null,
        profile: run.profile ?? (run.mode == null && run.isTest == null ? same?.profile : undefined), isTest: run.isTest, mode: run.mode,
        canAct: run.canAct, canStart: run.canStart, cancelRequested: run.cancelRequested,
        journeyRunId: run.journeyRunId, dataHidden: run.dataHidden,
    };
}

/** The loop itself, outside React so every method stays small and testable. */
class RunFollower {
    private current: Following | null = null;
    private seq = 0;
    private t: TranslateFn;
    /** The last run id followed: a `dryrun` event for it was seen live and is not replayed. */
    private lastId: string | null = null;

    constructor(private readonly setState: SetState, private readonly pollRows: PollRows, private readonly phaseOf: PhaseOf, t: TranslateFn) {
        this.t = t;
    }

    language(t: TranslateFn): void { this.t = t; }

    /** The run being followed, if any. */
    following(): { id: string; kind: FollowKind } | null {
        return this.current ? { id: this.current.id, kind: this.current.kind } : null;
    }

    /** Follow `runId` from now on: a 'running' stub, then the loop. Resolves when it first pauses or ends, null when replaced. */
    follow(runId: string, opts: FollowOptions = {}): Promise<SettledRun | null> {
        const kind = opts.kind || 'full';
        const stub: DryRun = { id: runId, status: 'running', startedAt: (opts.startedAt as DryRun['startedAt']) ?? null };
        if (opts.testMode) stub.profile = { kind: opts.testMode === 'dry' ? 'dry' : 'test' };
        this.setState(s => ({ ...s, dryRun: stub, steps: kind === 'full' ? [] : s.steps }));
        return this.start(runId, kind, null);
    }

    /** Follow a journey from its root (or any leg): GET /runs/:id reports the leg that ran last, /steps merges them all. */
    followJourney(rootRunId: string): Promise<SettledRun | null> {
        return this.follow(rootRunId, { kind: 'journey' });
    }

    /** Stop the loop. The run on screen stays as it is. */
    stop(): void {
        const f = this.current;
        if (!f) return;
        if (f.timer) clearTimeout(f.timer);
        this.current = null;
        f.request?.abort();
        f.resolve(null);
    }

    /**
     * Put a run the caller already holds on screen: a start that answered with
     * the finished run, the AI builder's `dryrun` event, a restored run. A run
     * that is not over yet is followed from here (its rows merge), so nothing
     * written here can stay 'running'. `fromStream` bumps the replay counter
     * unless the run was followed live.
     */
    adopt(run: DryRun | null | undefined, steps?: unknown, opts: { merge?: boolean; fromStream?: boolean } = {}): void {
        if (!run) { this.settle(); return; }
        const replay = !!opts.fromStream && !(run.id && run.id === this.lastId);
        const snapshot = Array.isArray(steps) ? editorStepRows(steps) : null;
        this.setState(s => {
            const rows = snapshot && opts.merge ? mergeRows(s.steps, snapshot) : snapshot ?? s.steps;
            return { ...s, dryRun: run, steps: rows, dryRunSeq: replay ? (s.dryRunSeq || 0) + 1 : s.dryRunSeq };
        });
        const id = typeof run.id === 'string' ? run.id : null;
        if (!id || this.phaseOf(run).terminal) {
            this.stop();
            return;
        }
        if (this.current?.id !== id) void this.start(id, 'journey', Array.isArray(steps) && steps.length ? snapshotKey(run) : null);
    }

    /**
     * A start that failed: no run record is coming, so a 'running' or 'queued'
     * stub becomes 'error' (BFSF-360: left running, every ▶ Execute stays
     * disabled). A run that reported a real status is left alone; the rows stay.
     */
    settle(): void {
        this.stop();
        this.setState(s => (s.dryRun && (s.dryRun.status === 'running' || s.dryRun.status === 'queued')
            ? { ...s, dryRun: { ...s.dryRun, status: 'error' } }
            : s));
    }

    /** Dismiss the run: stop following it and clear the canvas. */
    clear(): void {
        this.stop();
        this.setState(s => ({ ...s, dryRun: null, steps: [] }));
    }

    private start(id: string, kind: FollowKind, snapshot: string | null): Promise<SettledRun | null> {
        this.stop();
        const token = ++this.seq;
        this.lastId = id;
        let resolve: Following['resolve'] = () => {};
        const settled = new Promise<SettledRun | null>(r => { resolve = r; });
        this.current = { id, kind, token, failures: 0, failedAt: null, rowFailures: 0, snapshot, settled: false, timer: null, resolve };
        void this.tick(token);
        return settled;
    }

    private live(token: number): Following | null {
        return this.current && this.current.token === token ? this.current : null;
    }

    private schedule(token: number, ms: number): void {
        const f = this.live(token);
        if (f) f.timer = setTimeout(() => { void this.tick(token); }, ms);
    }

    /** Stop outstanding reads on a switch. A stalled connection cannot lock Execute forever. */
    private async tick(token: number): Promise<void> {
        const f = this.live(token);
        if (!f) return;
        f.timer = null;
        const request = new AbortController();
        f.request = request;
        const timeout = setTimeout(() => request.abort(), REQUEST_TIMEOUT_MS);
        try {
            const read = await readRun(f.id, request.signal);
            if (!this.live(token)) return;
            if (read.kind !== 'ok') { this.unreadable(f, read.kind === 'gone'); return; }
            await this.apply(f, read.run, request.signal);
        } catch (err) {
            if (this.live(token)) this.unreadable(f, unavailable(err));
        } finally {
            clearTimeout(timeout);
            if (f.request === request) f.request = undefined;
        }
    }

    private async apply(f: Following, run: DryRun, signal: AbortSignal) {
        const { phase, terminal } = this.phaseOf(run);
        const key = snapshotKey(run);
        if (phase === 'running') this.markRunning(f.id, run);
        const rows = phase === 'running' || key !== f.snapshot
            ? await this.pollRows(f.id, { merge: f.kind !== 'full', signal }).catch(missingOrRevoked) : [];
        if (!this.live(f.token)) return;
        f.failures = 0;
        f.failedAt = null;
        if (phase === 'running') {
            f.snapshot = null;
            this.schedule(f.token, FOLLOW_RUNNING_MS);
            return;
        }
        if (!Array.isArray(rows)) {
            this.missingRows(f, run, terminal);
            return;
        }
        f.rowFailures = 0;
        f.snapshot = key;
        this.settleOn(f, run, rows, terminal);
    }

    /** The result itself is known. A temporary /steps failure must not freeze yesterday's output in place. */
    private missingRows(f: Following, run: DryRun, terminal: boolean) {
        f.rowFailures += 1;
        if (f.rowFailures <= ROW_RETRIES) {
            this.schedule(f.token, FOLLOW_RUNNING_MS);
            return;
        }
        f.snapshot = null;
        const error = this.t('automation_canvas.steps_unavailable', 'Could not load the step results. Open Runs to try again.');
        this.setState(s => ({ ...s, steps: [], error: s.error || error }));
        this.settleOn(f, run, [], terminal);
    }

    /** Paused or over: the run row replaces the stub, the first such answer resolves follow(), a pause is read on slowly. */
    private settleOn(f: Following, run: DryRun, rows: StepRows, terminal: boolean): void {
        const row = { ...run, id: run.id || f.id };
        this.setState(s => ({ ...s, dryRun: row }));
        if (!f.settled) { f.settled = true; f.resolve({ run: row, steps: rows }); }
        if (terminal) { this.current = null; return; }
        this.schedule(f.token, FOLLOW_PAUSED_MS);
    }

    /** Fail closed on lost access, including when only the second request was refused. */
    private unreadable(f: Following, gone: boolean): void {
        if (!gone) {
            f.failedAt ??= Date.now();
            if (Date.now() - f.failedAt < FOLLOW_FAILURE_WINDOW_MS) {
                const delay = Math.min(15_000, FOLLOW_RUNNING_MS * 2 ** f.failures++);
                this.schedule(f.token, delay);
                return;
            }
        }
        this.stop();
        const error = this.t('automation_canvas.lost_run', LOST_RUN_MESSAGE);
        // Never leave old approval, form, input, or output details behind.
        this.setState(s => ({ ...s, steps: [], dryRun: { id: f.id, status: 'error', canAct: false }, error: s.error || error }));
    }

    private markRunning(id: string, run: DryRun): void {
        this.setState(s => {
            const dryRun = runningSnapshot(id, run, s.dryRun);
            return deepEqual(dryRun, s.dryRun) ? s : { ...s, dryRun };
        });
    }
}

/** Rows by stepId: the incoming rows win, the others stay. */
function mergeRows(prev: StepRows, next: StepRows): StepRows {
    const byId = new Map((prev || []).map(st => [st.stepId, st]));
    for (const ns of next) byId.set(ns.stepId, ns);
    return Array.from(byId.values());
}

async function readRun(id: string, signal: AbortSignal): Promise<RunRead> {
    try {
        const r = await apiRequest('GET /api/automation/runs/{id}', { params: { id }, init: { signal } });
        const j = await r.json().catch(() => null);
        const run = j && typeof j === 'object' ? (j as { run?: unknown }).run : null;
        if (!run || typeof run !== 'object') return { kind: 'failed' };
        const row = run as DryRun;
        if ((row.id && row.id !== id) || !row.status) return { kind: 'failed' };
        return { kind: 'ok', run: row };
    } catch (err) {
        if (unavailable(err)) return { kind: 'gone' };
        if (signal.aborted) return { kind: 'failed' };
        logger.debug('A transient read must not end the follow; the next tick retries.', err);
        return { kind: 'failed' };
    }
}

export interface FollowedRunApi {
    follow: (runId: string, opts?: FollowOptions) => Promise<SettledRun | null>;
    followJourney: (rootRunId: string) => Promise<SettledRun | null>;
    stop: () => void;
    adopt: (run: DryRun | null | undefined, steps?: unknown, opts?: { merge?: boolean; fromStream?: boolean }) => void;
    settle: () => void;
    clear: () => void;
    /** The run being followed right now, if any. */
    current: () => { id: string; kind: FollowKind } | null;
}

/** The tracker for one builder; its methods are stable for the builder's lifetime. */
export default function useFollowedRun({ setState, pollRows, phaseOf }: { setState: SetState; pollRows: PollRows; phaseOf: PhaseOf }): FollowedRunApi {
    const { t } = useTranslation();
    const [follower] = useState(() => new RunFollower(setState, pollRows, phaseOf, t));
    useEffect(() => follower.language(t), [follower, t]);
    useEffect(() => () => follower.stop(), [follower]);
    return useMemo<FollowedRunApi>(() => ({
        follow: (runId, opts) => follower.follow(runId, opts),
        followJourney: (rootRunId) => follower.followJourney(rootRunId),
        stop: () => follower.stop(),
        adopt: (run, steps, opts) => follower.adopt(run, steps, opts),
        settle: () => follower.settle(),
        clear: () => follower.clear(),
        current: () => follower.following(),
    }), [follower]);
}
