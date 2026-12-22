// @typecheck strict
'use strict';
/**
 * The one way a "Find repeating work" scan reads a connected app, in either
 * mode: the pattern sources' server-chosen reads and the ideas mode's model-
 * chosen ones.
 *
 * Every read:
 *   - stops when the scan is stopped (the client went away);
 *   - passes the Privacy Shield's tool block lists first ("Outside tools" /
 *     "Own server"): a read whose arguments carry a blocked category is
 *     refused, never made, and the refusal is filed as a guardrail event;
 *   - runs inside its own capture context, so the ledger row names where the
 *     read went and the dispatcher does not write a second one;
 *   - is written to the egress ledger with the caller's audit base, whose
 *     source is `pattern_scan`. The miner's ledger reader takes chat sources
 *     only, so the scan's own reads never count as the user's work next time.
 *
 * What happens to the result is the caller's business: the pattern sources
 * template it in-process and drop it, the ideas mode guards it on its way to
 * a model.
 */

const { depsWith } = require('./depsWith');
const { bestEffort } = require('../../utils/bestEffort');

const LOADERS = {
    executeTool: () => require('../../core/tools/toolDispatcher').executeTool,
    captureCall: () => require('../../core/http/captureCall').captureCall,
    logEgress: () => require('../../core/automationRunner/safety').logEgress,
    toolLoopGate: () => require('../../core/privacy/toolPiiGate').toolLoopGate,
    logGuardrailEvent: () => (/** @type {Parameters<typeof import('../../stores/guardrailEventStore').logGuardrailEvent>[0]} */ row) => require('../../stores/guardrailEventStore').logGuardrailEvent(row),
};

/** @param {Record<string, any>|null|undefined} overrides */
const depsFor = (overrides) => depsWith(LOADERS, overrides);

/**
 * `ok` with the value, or not: with the error, or with the Shield's refusal.
 * @typedef {{ ok: boolean, value?: any, error?: any, refusal?: { uiResult: string, modelError: string } }} ReadResult
 */

/**
 * The scan's signal and a caller's (a source's own time limit), as one.
 * @param {AbortSignal | undefined} a
 * @param {AbortSignal | undefined} b
 */
function bothSignals(a, b) {
    const list = [a, b].filter((s) => s !== undefined);
    return list.length > 1 ? AbortSignal.any(list) : list[0];
}

/**
 * @param {{
 *   userId: string, orgId?: string|null, session?: any,
 *   policy: { shield?: any, [k: string]: any }, auditBase: Record<string, any>,
 *   signal?: AbortSignal, tag?: string, resolvePolicy?: () => Promise<import('../../core/automationRunner/safety').SafetyPolicy>,
 * }} ctx
 * @param {Partial<{ executeTool: Function, captureCall: Function, logEgress: Function, toolLoopGate: Function, logGuardrailEvent: Function }>|null} [overrides]
 * @returns {{
 *   read: (name: string, args: Record<string, unknown>, opts?: { signal?: AbortSignal }) => Promise<ReadResult>,
 *   gate: { refuse: (toolName: string, args: object) => Promise<any>, forModel: (content: any, toolName: string) => Promise<any> },
 * }}
 */
function makeScanReader(ctx, overrides = null) {
    const d = depsFor(overrides);
    const { resolvePolicy } = ctx;
    const tag = ctx.tag || 'SuggestionScan';
    const shield = resolvePolicy ? () => require('../../core/privacy/toolPiiGate')
        .resolveToolShield(async () => (await resolvePolicy()).shield, tag) : ctx.policy?.shield ?? null;
    const gate = d.toolLoopGate({
        shield,
        tag,
        audit: (/** @type {object} */ fields) => Promise.resolve(d.logGuardrailEvent({ ...ctx.auditBase, ...fields })),
    });

    /**
     * @param {string} name
     * @param {Record<string, unknown>} args  the tool's JSON arguments
     * @param {{ signal?: AbortSignal }} [opts]
     * @returns {Promise<ReadResult>}
     */
    async function read(name, args, opts = {}) {
        const signal = bothSignals(ctx.signal, opts.signal);
        if (signal?.aborted) return { ok: false, error: Object.assign(new Error('scan stopped'), { code: 'aborted' }) };
        const refusal = await gate.refuse(name, args);
        if (refusal) return { ok: false, refusal };
        const t0 = Date.now();
        const call = await d.captureCall(() => d.executeTool(name, args, {
            userId: ctx.userId, session: ctx.session, orgId: ctx.orgId ?? null, signal,
        }));
        try {
            await d.logEgress(/** @type {Parameters<typeof d.logEgress>[0]} */ ({
                toolName: name, toolArgs: args,
                ...(call.ok ? { result: call.value } : { error: call.error }),
                probe: call.probe, policy: await egressPolicy(ctx), auditBase: ctx.auditBase, mode: 'live', durationMs: Date.now() - t0,
            }));
        } catch (err) { bestEffort('automation/patterns/scanReader:read', err); /* never fail a scan on audit logging */ }
        return call.ok ? { ok: true, value: call.value } : { ok: false, error: call.error };
    }

    return { read, gate };
}

/** @param {Parameters<typeof makeScanReader>[0]} ctx */
async function egressPolicy(ctx) {
    if (!ctx.resolvePolicy) return ctx.policy;
    try {
        return await ctx.resolvePolicy();
    } catch (error) {
        bestEffort('automation/patterns/scanReader:egressPolicy', error);
        return { ...ctx.policy, monitorIntegrations: false, piiEnabled: false };
    }
}

/**
 * The reader as the `executeTool(name, args, { signal })` the pattern sources
 * take: a value, or a throw the source turns into a skipped step. The signal
 * is the source's own (its time limit), on top of the scan's.
 * @param {{ read: (name: string, args: Record<string, unknown>, opts?: { signal?: AbortSignal }) => Promise<ReadResult> }} reader
 */
function asToolExecutor(reader) {
    return async (/** @type {string} */ name, /** @type {Record<string, unknown>} */ args, /** @type {{ signal?: AbortSignal }} */ opts = {}) => {
        const r = await reader.read(name, args, { signal: opts?.signal });
        if (r.ok) return r.value;
        // Its own code, so the scan's details say "blocked by Privacy Shield", not "could not be read".
        if (r.refusal) throw Object.assign(new Error(`${name}: refused by the Privacy Shield`), { code: 'shield' });
        throw r.error || new Error(`${name}: read failed`);
    };
}

module.exports = { makeScanReader, asToolExecutor };
