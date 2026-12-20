import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { callbackTarget, waitIssue, type WaitConfig, type WaitStatus } from '../automationModel/durableWait.mts';
import { assertStageDispatch } from './stageDispatch.mts';
import { resolvePublicBaseUrl } from '../../utils/publicUrl.js';

type Context = Parameters<typeof assertStageDispatch>[0] & {
    runId?: string;
    tokenVault?: object;
    layerStack?: unknown[];
    stepRecord?: { parentStepId?: string | null; suppress?: boolean };
    _branchIndex?: number;
    definition?: Parameters<typeof callbackTarget>[0];
};

type Callback = { stepId: string; token: string };
// The run vault is a shared object on every context copy. No serialisable
// property, binding or vault entry ever holds the callback credential.
const callbacks = new WeakMap<object, Callback>();

export const mintCallbackToken = () => randomBytes(32).toString('base64url');
export const callbackHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const callbackUrl = (runId: string, base: string) =>
    base + '/api/automation/waits/' + encodeURIComponent(runId) + '/callback';

export function acceptsCallback(hash: string, token: string) {
    const expected = Buffer.from(hash, 'hex');
    const actual = Buffer.from(callbackHash(token), 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function requireMainFlow(ctx: Context, step: { forEach?: unknown }) {
    if (step.forEach || ctx.layerStack?.length || ctx.stepRecord?.parentStepId || ctx.stepRecord?.suppress || ctx._branchIndex != null) {
        throw new Error('Use a saved wait in the main flow, outside loops, branches and layers.');
    }
}

type CallbackRequest = { method: string; sendUrl: string; headers: Record<string, unknown> };

function callbackBase(url: string | undefined, request: CallbackRequest) {
    const base = resolvePublicBaseUrl();
    if (!base.startsWith('https://')) throw new Error('Set the public HTTPS address of Bee Flow before sending callback credentials.');
    if (request.method !== 'POST' || !url?.startsWith('https://') || url.includes('{{') || new URL(request.sendUrl).origin !== new URL(url).origin) {
        throw new Error('A callback credential needs a POST request to a fixed HTTPS address.');
    }
    return base;
}

export async function callbackHeaders(step: { id: string; forEach?: unknown; url?: string }, ctx: Context,
    request: CallbackRequest, update: typeof import('../../stores/automationStore.js').updateRun) {
    requireMainFlow(ctx, step);
    const stepId = callbackTarget(ctx.definition || {}, step.id);
    if (!stepId || !ctx.runId || !ctx.tokenVault) throw new Error('Add one external callback wait directly after this request.');
    const base = callbackBase(step.url, request);
    const previous = callbacks.get(ctx.tokenVault);
    if (previous && previous.stepId !== stepId) throw new Error('Send only one callback credential per run leg.');
    const entry = previous || { stepId, token: mintCallbackToken() };
    callbacks.set(ctx.tokenVault, entry);
    const headers = { 'X-BeeFlow-Callback-Url': callbackUrl(ctx.runId, base), 'X-BeeFlow-Callback-Token': entry.token };
    const names = Object.keys(request.headers).map(key => key.toLowerCase());
    if (Object.keys(headers).some(key => names.includes(key.toLowerCase()))) throw new Error('Remove manual callback headers first.');
    // A receiver can answer before the original POST returns. Register only
    // the hash first, so that a different replica can distinguish that race
    // from a bad credential without resuming an unfinished request.
    const registered = await update(ctx.runId, { callbackTokenHash: callbackHash(entry.token) },
        { status: 'running', notCancelled: true });
    if (!registered) throw new Error('The run stopped before callback delivery.');
    return headers;
}

export class DurableWaitRequired extends Error {
    stepId: string;
    expiresAt: string;
    waitStatus: WaitStatus;
    tokenHash: string | null;
    constructor(stepId: string, expiresAt: string, status: WaitStatus, tokenHash: string | null) {
        super('Waiting at step ' + stepId);
        this.stepId = stepId;
        this.expiresAt = expiresAt;
        this.waitStatus = status;
        this.tokenHash = tokenHash;
    }
}

export async function savedWait(step: WaitConfig & { id: string; forEach?: unknown }, ctx: Context, mode: string) {
    requireMainFlow(ctx, step);
    if (mode === 'live') await assertStageDispatch(ctx, step.waitMode === 'callback' ? 'callback' : 'timer');
    const issue = waitIssue(step);
    if (issue) throw new Error(issue);
    const now = Date.now();
    const until = step.waitMode === 'until';
    const due = until ? Date.parse(String(step.until)) : now + Number(step.callbackTimeoutSeconds) * 1000;
    const expiresAt = new Date(due).toISOString();
    if (mode === 'dry_run' || due <= now) {
        return { output: { resumedAt: new Date(now).toISOString(), expiresAt, ...(mode === 'dry_run' ? { _dryRun: true } : {}) } };
    }
    const issued = ctx.tokenVault && callbacks.get(ctx.tokenVault);
    const tokenHash = !until && issued?.stepId === step.id ? callbackHash(issued.token) : null;
    throw new DurableWaitRequired(step.id, expiresAt, until ? 'awaiting_time' : 'awaiting_callback', tokenHash);
}
