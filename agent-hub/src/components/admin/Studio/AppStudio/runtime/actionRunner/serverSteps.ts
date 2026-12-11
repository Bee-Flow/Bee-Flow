/**
 * The two ways a sequence step reaches the server: the plain JSON /step
 * dispatch, and ai_browse, which streams over its own SSE endpoint.
 */
import { actionsUrl, getAuthed, postJson } from '@/api/actionHttp';
import { parseSseStream } from '../sseStream';
import { BROWSE_STEP_DEADLINE_MS, CANCELLED, POLL_INTERVAL_MS, STEP_DEADLINE_MS, quotaToast, readJson, sleep } from './core';
import type { EffectObject, Translate, Vars } from './core';
import type { RunnerContext } from './runnerContext';
import type { BrowseEvent } from '../BrowserRunContext';
import { errorName } from '@/utils/caughtError';
import type { RunTrack } from './runEnd';
import { BODY_TOO_LARGE, bodyTooLargeText } from './bodyTooLarge';

/**
 * A step the SERVER answered with a failure (ok:false, or a non-2xx status).
 * `retryable` says whether trying again can help (the server's flag; for a
 * bare status only a 5xx other than 501). A deadline abort or a network error
 * stays a plain Error: its outcome is unknown, so it is never retried.
 */
export class StepFailure extends Error {
    code: string | null = null;
    retryable = false;
    status = 0;
    attempts = 1;
    /** The kind of the step that failed (error.step in a handler). */
    stepKind: string | null = null;
    /** A field rule refused the write: one sentence per form field name (the server's `fieldErrors`). */
    fieldErrors: Record<string, string> | null = null;
}

/** The server's `fieldErrors` map, strings only; null when there is none. */
function fieldErrorsOf(raw: unknown): Record<string, string> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
    return Object.keys(out).length ? out : null;
}

function stepFailure(message: string, init: { code?: unknown; retryable: boolean; status: number; fieldErrors?: unknown }): StepFailure {
    const f = new StepFailure(message);
    f.code = typeof init.code === 'string' && init.code ? init.code : null;
    f.retryable = init.retryable;
    f.status = init.status;
    f.fieldErrors = fieldErrorsOf(init.fieldErrors);
    return f;
}

/** The `error` a handler reads ({ message, step, code, attempts, stepIndex? }). */
export interface ErrorScope {
    message: string;
    step: string;
    code: string | null;
    attempts: number;
    stepIndex?: number;
}

/** A running sequence's state, threaded (and mutated) through its steps. */
export interface SeqState {
    actionId: string;
    formValues: Record<string, unknown>;
    vars: Vars;
    item: unknown;
    index: number | undefined;
    value: unknown;
    lastResult: unknown;
    appEffects: EffectObject | null | undefined;
    effectsUnknown?: boolean;
    error: string | null;
    /** Inside a called action: the params it reads as params.<name>. */
    params?: Record<string, unknown>;
    /** Inside a called action: the call_action ordinals from the root (actionId stays the ROOT). */
    callPath?: number[];
    /** Inside an onError handler: the failure it handles (scope root `error`, sent with each step). */
    errorScope?: ErrorScope | null;
    /** The run log's key of this click, shared by every copy of the state (./runEnd). */
    run?: RunTrack;
}

/**
 * The body both step endpoints take: the ordinal plus the scope roots the server declares.
 * `kind` (the step's kind) rides along only for an action that holds a step kind of the
 * registry, where the server asks for it: every other action posts what it always did.
 * `wide` is what ./scopeVars adds: the variables the step reads (in place of `st.vars`) and, for
 * an app with the wide server scope, the roots it names (./wideScope).
 */
function stepBody(stepIndex: number | undefined, st: SeqState, kind?: string, wide: Record<string, unknown> = {}): Record<string, unknown> {
    const body: Record<string, unknown> = { stepIndex, formValues: st.formValues || {}, vars: st.vars || {}, ...wide };
    if (kind) body.kind = kind;
    if (st.item !== undefined) body.item = st.item;
    // `index` is a declared server scope root and the loop tracks it,
    // but it was never put in the body: a create_record inside a loop
    // whose column read `index + 1` wrote NaN into every row, while the
    // loop itself iterated perfectly.
    if (st.index !== undefined) body.index = st.index;
    // `value` rides along like item/index — it too is a declared server
    // scope root that otherwise arrives undefined in every server step.
    if (st.value !== undefined) body.value = st.value;
    // A step inside a called action: the URL keeps the root action, the
    // server walks callPath to the step and reads params.<name>.
    if (st.callPath && st.callPath.length) body.callPath = st.callPath;
    if (st.params && Object.keys(st.params).length) body.params = st.params;
    // A server step inside an onError handler reads error.message / error.step.
    if (st.errorScope) body.error = st.errorScope;
    // The run log: every server step of one click carries the same run key.
    if (st.run) {
        body.runKey = st.run.runKey;
        st.run.serverSteps += 1;
    }
    return body;
}

/** POSTs a step, turning a deadline abort into the given readable error. */
async function postStep(url: string, body: Record<string, unknown>, deadlineMs: number, tooLong: () => string): Promise<Response> {
    try {
        return await postJson(url, body, deadlineMs);
    } catch (err) {
        const name = errorName(err);
        if (name === 'TimeoutError' || name === 'AbortError') throw new Error(tooLong());
        throw err;
    }
}

/**
 * A failed answer as a StepFailure: the real reason, the server's code, and
 * whether a retry can help (the server's flag; for a bare status only a 5xx
 * other than 501).
 */
function throwOnFailure(res: Response, payload: Record<string, unknown> | null, tr: Translate, forOwner: boolean): void {
    // A quota rejection (409 body or ok:false step result) gets its
    // own actionable copy instead of the raw server error.
    if (payload?.code === 'quota_exceeded') throw stepFailure(quotaToast(tr), { code: 'quota_exceeded', retryable: false, status: res.status });
    // Too much to send: what is too big, both sizes, and (in Studio) how to build it differently.
    const tooLarge = bodyTooLargeText(payload, tr, forOwner);
    if (tooLarge) throw stepFailure(tooLarge, { code: BODY_TOO_LARGE, retryable: false, status: res.status });
    if (!res.ok) {
        throw stepFailure((payload?.error as string) || tr('studio_apps_runtime.actions.step_failed_status', 'The step failed ({status})', { status: res.status }), {
            code: payload?.code, retryable: payload?.retryable === false ? false : res.status >= 500 && res.status !== 501, status: res.status,
        });
    }
    if (payload && payload.ok === false) {
        throw stepFailure((payload.error as string) || tr('studio_apps_runtime.actions.step_failed', 'The step failed.'), {
            code: payload.code, retryable: payload.retryable !== false, status: res.status, fieldErrors: payload.fieldErrors,
        });
    }
}

export async function dispatchServerStep(ctx: RunnerContext, stepIndex: number | undefined, st: SeqState, kind?: string, wide?: Record<string, unknown>): Promise<unknown> {
    const { appId, draft, tr } = ctx;
    const qs = draft ? '?draft=1' : '';
    // The deadline is longer than the server's own AI ceiling, so its message
    // wins when it has one. This is the backstop for the case where it does
    // not: a provider adapter that ignores timeoutMs would otherwise leave
    // the spinner up forever.
    const res = await postStep(
        `${actionsUrl(appId)}/${encodeURIComponent(st.actionId)}/step${qs}`,
        stepBody(stepIndex, st, kind, wide),
        STEP_DEADLINE_MS,
        () => tr('studio_apps_runtime.actions.step_too_long', 'That took too long and was stopped. Try again, or with fewer documents.'),
    );
    const payload = await readJson(res);
    throwOnFailure(res, payload, tr, draft);
    const job = stepJobOf(payload);
    if (job) return followStepJob(ctx, st.actionId, job, qs);
    return payload && payload.result !== undefined ? payload.result : payload;
}

/** A step the server runs as a job (an Investigate AI step): its id and how long it may take. */
interface StepJob { jobId: string; waitMs: number | null }

function stepJobOf(payload: Record<string, unknown> | null): StepJob | null {
    const pending = payload?.pending as { jobId?: unknown; waitMs?: unknown } | undefined;
    if (!pending || typeof pending.jobId !== 'string' || !pending.jobId) return null;
    const waitMs = typeof pending.waitMs === 'number' && pending.waitMs > 0 ? pending.waitMs : null;
    return { jobId: pending.jobId, waitMs };
}

// Above the job's own limit, so the server's time-out answer wins the race; an hour when it has none.
const STEP_JOB_GRACE_MS = 60_000;
const STEP_JOB_FALLBACK_MS = 60 * 60_000;
// Polls in a row that may fail (a dropped connection, a 5xx, the status limiter) before the step gives up.
const STEP_JOB_MISSES = 5;

/**
 * Follows a step job until it is done: a short GET every POLL_INTERVAL_MS, never a request held open for minutes
 * (the proxy and the step deadline would end it). The done answer is the /step answer, read the same way.
 * Leaving the app stops the polling; the server stops a job nobody asks about any more.
 */
async function followStepJob(ctx: RunnerContext, actionId: string, job: StepJob, qs: string): Promise<unknown> {
    const { appId, tr, draft } = ctx;
    const url = `${actionsUrl(appId)}/${encodeURIComponent(actionId)}/step/jobs/${encodeURIComponent(job.jobId)}${qs}`;
    const deadline = Date.now() + (job.waitMs ? job.waitMs + STEP_JOB_GRACE_MS : STEP_JOB_FALLBACK_MS);
    let misses = 0;
    while (Date.now() < deadline) {
        await sleep(POLL_INTERVAL_MS);
        if (!ctx.alive.current) throw CANCELLED;
        let res: Response;
        try {
            res = await getAuthed(url);
        } catch (err) {
            if (++misses <= STEP_JOB_MISSES) continue;
            throw err;
        }
        const body = await readJson(res);
        if (!res.ok && (res.status === 429 || res.status >= 500) && ++misses <= STEP_JOB_MISSES) continue;
        if (res.status === 404) {
            throw stepFailure(tr('studio_apps_runtime.actions.step_job_lost', 'The server no longer knows this step. Run the action again.'), { code: 'step_job_lost', retryable: false, status: 404 });
        }
        throwOnFailure(res, body, tr, draft);
        misses = 0;
        if (body?.status === 'done') return body.result !== undefined ? body.result : body;
    }
    throw new Error(tr('studio_apps_runtime.actions.step_job_too_long', 'The investigation is taking too long and was given up on. Try again later.'));
}

async function readBrowseStream(res: Response, actionId: string, publish: RunnerContext['live']['current']['onBrowseEvent'], tr: Translate): Promise<unknown> {
    let final: unknown = null;
    let failed: unknown = null;
    await parseSseStream(res, (raw) => {
        const evt = raw as BrowseEvent & Record<string, unknown>;
        if (evt.type === 'result') {
            if (evt.ok) final = evt.result || {};
            else failed = evt.error || tr('studio_apps_runtime.actions.browse_failed', 'The browse step failed.');
        } else if (evt.type !== 'done' && evt.type !== 'ping' && publish) {
            publish(actionId, evt);
        }
    });
    if (failed) throw new Error(failed as string);
    return final || {};
}

// ai_browse streams from its OWN endpoint: a browser agent runs
// server-side and pushes screenshot/action events, which we forward to
// the live-preview store. The resultVar is resolved from the terminal
// {type:'result'} frame, exactly like a plain /step result.
export async function dispatchBrowseStep(ctx: RunnerContext, stepIndex: number | undefined, st: SeqState, kind?: string, wide?: Record<string, unknown>): Promise<unknown> {
    const { appId, draft, tr } = ctx;
    const { actionId } = st;
    const body = stepBody(stepIndex, st, kind, wide);
    const qs = draft ? '?draft=1' : '';
    const publish = ctx.live.current.onBrowseEvent;
    if (publish) publish(actionId, { type: 'reset' });

    // Above the server's 240s hard cap, so a specific server error wins the
    // race over this generic backstop.
    const res = await postStep(
        `${actionsUrl(appId)}/${encodeURIComponent(actionId)}/step/stream${qs}`,
        body,
        BROWSE_STEP_DEADLINE_MS,
        () => tr('studio_apps_runtime.actions.browse_too_long', 'The browse took too long and was stopped.'),
    );
    if (!res.ok || !res.body) {
        const payload = await readJson(res);
        throw new Error(bodyTooLargeText(payload, tr, draft) || (payload?.error as string) || tr('studio_apps_runtime.actions.browse_failed_status', 'The browse step failed ({status})', { status: res.status }));
    }
    return readBrowseStream(res, actionId, publish, tr);
}
