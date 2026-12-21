import type { BuilderStreamData } from '../hooks/builderStream';
import { readEventStream } from './readEventStream';
import { API_BASE, authFetch } from '../utils/helpers';
import { handleBuilderEvent } from '../hooks/appBuilderStream/events';
import type {
    AppBuilderDoneInfo,
    AppBuilderEventCtx,
    AppBuilderSendOptions,
    AppBuilderStreamDeps,
    Continuation,
    TurnOutcome,
} from '../hooks/appBuilderStream/types';
import { logger } from '../utils/logger';

// Shown when the build stream drops mid-flight (gateway timeout / network
// cut). Every draft is persisted server-side as it lands, so nothing is lost —
// guide the user instead of surfacing a raw "HTTP 504".
const STREAM_DROP_MESSAGE = 'The connection to the AI builder dropped while it was working. Your progress is saved — send your message again to continue.';

// The request body exceeded the server's parser limit — in practice only ever
// oversized attachments, since the rest of a turn is a few KB of JSON.
const OVERSIZE_MESSAGE = 'That message was too large to send — attach fewer or smaller images and try again.';

export interface RunTurnParams {
    message: string;
    options: AppBuilderSendOptions;
    failTurn: (msg: string, code?: string) => void;
}

function requestBody(
    deps: AppBuilderStreamDeps,
    message: string,
    options: AppBuilderSendOptions,
): string {
    const plan = options.plan && typeof options.plan === 'object' ? options.plan : undefined;
    const context = options.context && typeof options.context === 'object' ? options.context : undefined;
    const images = Array.isArray(options.images) && options.images.length ? options.images : undefined;
    return JSON.stringify({
        // A continuation carries no user text — the server resumes
        // from the continueToken; a plan approval may also be textless.
        message: message || undefined,
        appId: deps.appId || undefined,
        builderSessionId: deps.sessionIdRef.current || undefined,
        modelTier: options.modelTier || 'auto',
        // The editor's current focus (selection / screen / bound table).
        context,
        // Plan-first UX: force/suppress the plan (quick actions send
        // 'never'); approve an edited plan; resume a phased build.
        planMode: options.planMode || undefined,
        // The assistant's work mode; absent for a host's brief / pinned tier.
        workMode: options.workMode || undefined,
        plan,
        continueToken: options.continueToken || undefined,
        // Screenshots the user pasted/attached, as data URLs.
        images,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Amsterdam',
    });
}

/**
 * The body of a team run: the request and where it belongs, or the start of the plan that waits
 * (its id only: the server runs the plan it kept). No images, no continuation.
 */
function teamRequestBody(deps: AppBuilderStreamDeps, message: string, options: AppBuilderSendOptions): string {
    return JSON.stringify({
        ...(options.teamStart ? { start: { planId: options.teamStart.planId } } : {
            message,
            // Only a new request has editor focus. A start names the exact server-held plan.
            context: options.context && typeof options.context === 'object' ? options.context : undefined,
        }),
        // How to work keeps its meaning with a team: the modes that plan first wait for the person's OK.
        workMode: options.workMode || undefined,
        appId: deps.appId || undefined,
        builderSessionId: deps.sessionIdRef.current || undefined,
        modelTier: options.modelTier || 'auto',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Amsterdam',
    });
}

/** The user-facing text for a request that threw (a stop() abort says nothing). */
function failureText(failure: Error): string {
    const looksLikeDrop = /network|fetch|terminated|timeout|aborted|closed/i.test(failure.message || '');
    return looksLikeDrop ? STREAM_DROP_MESSAGE : (failure.message || 'Stream failed');
}

/**
 * Codes the pane knows copy for (chat/builderPaneModel). A refusal before the
 * stream opens is plain JSON, so its status and `code` stand in for the
 * in-stream `error` event's code: without them a 429 or 402 would show raw
 * server text and no "Try again".
 */
const STATUS_CODES: Record<number, string> = { 402: 'subscription_limit', 429: 'rate_limited' };
const KNOWN_CODES = new Set(['subscription_limit', 'rate_limited', 'model_unavailable', 'transient_upstream', 'team_run_active', 'team_plan_gone', 'team_plan_stale', 'team_build_off']);

/** The server's message and taxonomy code from a non-2xx response. */
async function refusalOf(resp: Response): Promise<{ message: string; code?: string }> {
    let message = '';
    let bodyCode: string | undefined;
    try {
        const body = await resp.json();
        message = (body && (body.error || body.message)) || '';
        if (typeof message !== 'string') message = JSON.stringify(message);
        if (typeof body?.code === 'string') bodyCode = body.code;
    } catch {
        message = resp.statusText || '';
    }
    const code = bodyCode && KNOWN_CODES.has(bodyCode) ? bodyCode : STATUS_CODES[resp.status];
    return { message: message || `HTTP ${resp.status}`, code };
}

/**
 * Whether this turn is a team's (several agents led by a coordinator): Team is chosen and there is
 * something for it to do. "Just advise" builds nothing: it is the assistant's own turn, whoever
 * was chosen to build.
 */
function isTeamTurn(options: AppBuilderSendOptions, message: string): boolean {
    if (options.team !== true || options.workMode === 'discuss') return false;
    return !!message || !!options.teamStart;
}

/** POST the turn and feed every SSE event to its handler; a dropped stream fails the turn. */
async function streamResponse(ctx: AppBuilderEventCtx, ac: AbortController, message: string): Promise<void> {
    const { outcome, fail, options } = ctx;
    // A team run is a turn of its own route; everything after the request is the same stream.
    const team = isTeamTurn(options, message);
    const resp = await authFetch(`${API_BASE}/api/studio-apps/builder/${team ? 'team/stream' : 'stream'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: team ? teamRequestBody(ctx, message, options) : requestBody(ctx, message, options),
        signal: ac.signal,
    });
    if (!resp.ok || !resp.body) {
        const isGateway = resp.status === 504 || resp.status === 502 || resp.status === 408;
        // A 413 never reaches the route (the body parser rejects it), so
        // it has no server-authored message — say what actually happened.
        if (resp.status === 413) fail(OVERSIZE_MESSAGE);
        else if (isGateway) fail(STREAM_DROP_MESSAGE);
        else {
            const refusal = await refusalOf(resp);
            fail(refusal.message, refusal.code);
        }
        return;
    }
    for await (const { event, data } of readEventStream<BuilderStreamData>(resp, { signal: ac.signal })) {
        handleBuilderEvent(ctx, event, data);
    }
    // The stream closed without a terminal event — a proxy cut the
    // connection mid-build. Fail the turn so the editor unlocks.
    // A stop() abort is not a drop: stop() already settled the turn.
    if (!outcome.sawDone && !outcome.errored && !ac.signal.aborted) fail(STREAM_DROP_MESSAGE);
}

/**
 * Stream ONE turn against the builder route. Returns `{ continuation }` — the
 * `{ token, nextPhase }` payload when the model exhausted its budget mid-plan
 * and the build should auto-resume, else null. `failTurn` is shared with the
 * caller so an error in any leg of a continued build settles the whole action.
 */
export async function runBuilderTurn(
    deps: AppBuilderStreamDeps,
    { message, options, failTurn }: RunTurnParams,
): Promise<{ continuation: Continuation | null; doneInfo: AppBuilderDoneInfo | null }> {
    if (deps.abortRef.current) {
        try { deps.abortRef.current.abort(); } catch (err) { logger.debug('already settled', err); }
    }
    const ac = new AbortController();
    deps.abortRef.current = ac;

    const outcome: TurnOutcome = { sawDone: false, errored: false, continuation: null, doneInfo: null };
    // Wrap the shared failTurn so a terminal `error` event doesn't ALSO
    // trip the "stream closed without done" drop path below (two errors).
    // `code` is the server's taxonomy code (in-stream errors only).
    const fail = (msg: string, code?: string) => { outcome.errored = true; failTurn(msg, code); };
    const ctx = { ...deps, options, outcome, fail };

    try {
        await streamResponse(ctx, ac, message);
    } catch (e) {
        const failure = e instanceof Error ? e : new Error(String(e));
        if (failure.name !== 'AbortError' && !outcome.errored) fail(failureText(failure));
    }
    return { continuation: outcome.continuation, doneInfo: outcome.doneInfo };
}
