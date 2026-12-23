// @typecheck
/**
 * The sandboxed code step and its two egress bridges (ctx.integrations and
 * ctx.http). The sandbox itself is automation/'s (isolated-vm), reached
 * through ./featurePorts.js; every call the code makes leaves through the
 * same guard and ledger as any other outbound step (./outboundGuard.js).
 *
 * ── THE DRY-RUN HONESTY RULE (the other executors refer to this block) ──
 * A dry run performs every check that has no side effect exactly as a live
 * run would, and never records a refusal as success. What a live run would
 * refuse is, in a dry run:
 *   - an ERROR row, when the cause is the automation itself (a syntax error,
 *     a blocked pattern, a missing required parameter, a binding that reads a
 *     field of REAL upstream data that is not there, a tool the owner may not
 *     use); or
 *   - an AMBER skip with skippedReason 'would_fail_live', when the cause is
 *     the environment the rehearsal runs in (a sandbox that is not installed
 *     here, an app that is not connected) — the author cannot fix that in the
 *     definition, but must not read the row as green either.
 * Only data the dry run itself made up (a simulated write's sample, a
 * synthetic trigger) is exempt: a miss on that is the rehearsal's own
 * artefact, not a prediction of the live run.
 */

'use strict';

const { resolveInputs } = require('../automationModel/bind');
const { shieldPart, joinShieldedUrl } = require('./httpQuery');
const { runnerPort } = require('./featurePorts');
const { prepareCodeRun } = require('./codeStepGuard');
const { blockingFindings } = require('../automationModel/codeSafety');
const { isPrivateHost, guardOutbound } = require('./outboundGuard');
// Read as a module (not destructured) so a test that swaps
// shared.stepInputsSynthetic reaches this call.
const shared = require('./shared');
const safety = require('./safety');
// Each outbound call runs in its own capture context (core/http/captureCall.js).
const { captureCall: captured } = require('../http/captureCall');
const log = require('../../telemetry/log');
const { toolIdentity, permittedCatalog, rememberPermittedTools } = require('./toolIdentity');
const { fallback } = require('../../utils/bestEffort');

const sandbox = () => runnerPort('codeSandbox');

/**
 * A dry run that cannot run the code at all because the SANDBOX is not
 * installed on this server: an environmental cause (see the rule in the
 * header), so an amber 'would_fail_live' row, never a green one. A refusal
 * of the code itself (syntax, a blocked pattern, a missing parameter) is not
 * this: that throws in a dry run exactly as it does live.
 * @param {string} why
 */
function codeStepSkipped(why) {
    return {
        output: { _dryRun: true, skipped: `code-step skipped in dry-run: ${why}; a live run would fail here` },
        skippedReason: 'would_fail_live',
    };
}

/**
 * True when the guard refused on the declared PARAMETERS (a required value
 * missing, a value of the wrong type), not on the code itself: the code
 * parsed and holds no blocking finding.
 * @param {{ analysis: CodeAnalysis }} guard
 */
function isParamRefusal(guard) {
    return !!(guard.analysis && guard.analysis.ok && blockingFindings(guard.analysis).length === 0);
}

/**
 * A parameter refusal on inputs a dry run synthesised upstream: the
 * rehearsal's own artefact, labelled and amber, never green and never red.
 * @param {string} why
 */
function syntheticParamSkip(why) {
    return {
        output: { _dryRun: true, _dryRunSyntheticInputs: true, skipped: `code-step not run in dry-run: ${why} (the input comes from simulated data)` },
        skippedReason: 'synthetic_input',
    };
}

/**
 * The guard's refusal, in either mode. A refusal is a check with no side
 * effect: a rehearsal refuses exactly as a live run does (header rule), so
 * the typo is a red row now, not on the next live run. The one exemption is a
 * parameter refusal on inputs the dry run made up itself. Returns that skip,
 * or null when there is no refusal; throws otherwise.
 * @param {{ refusal: string|null, analysis: CodeAnalysis }} guard
 * @param {boolean} syntheticInputs
 */
function refusalOf(guard, syntheticInputs) {
    if (!guard.refusal) return null;
    if (syntheticInputs && isParamRefusal(guard)) return syntheticParamSkip(guard.refusal);
    throw new Error(guard.refusal);
}

/**
 * Secrets — step.inputs.secretKeys[] is an authoring-time declaration that
 * NOTHING in this build can honour. `runState.secrets` is initialised to `{}`
 * in execution.js and no bridge, resume path or store ever assigns to it, so
 * the sandbox cannot be handed a map of declared keys resolved to `null`. A step
 * declaring `secretKeys: ['stripe_key']`
 * would run with a credential of null and POST `Authorization: Bearer
 * null` to a third party, and the author would get no signal at all — the run would go
 * green. A declared-but-unfillable credential is a broken step, not a step
 * with an empty credential, so refuse it HERE, before any code runs and long
 * before an outbound call, rather than letting the failure happen at the far
 * end where the only evidence is a 401 from someone else's API.
 *
 * The sandbox raises the matching refusal for the other half of the lie —
 * code that calls ctx.secrets() without declaring anything (codeSandbox.js
 * header explains the whole shape). Nothing is passed as bridges.secrets any
 * more: the sandbox ignores it.
 */
function refuseDeclaredSecrets(step) {
    const declaredSecretKeys = Array.isArray(step.inputs?.secretKeys?.value) ? step.inputs.secretKeys.value
        : Array.isArray(step.inputs?.secretKeys) ? step.inputs.secretKeys
            : [];
    if (declaredSecretKeys.length > 0) {
        throw new Error(
            `This code step declares secretKeys (${declaredSecretKeys.join(', ')}), but `
            + sandbox().secretsNotConfiguredMessage());
    }
}

/**
 * Defense-in-depth permission check — mirrors execIntegrationAction's
 * re-resolve. step.allowedTools is design-time config; by the time a scheduled
 * automation actually fires, an org admin may have disabled the integration or
 * removed the user from the group that granted it. Re-resolve the user's
 * CURRENT allowed tool set (cached on ctx so this only runs once per run,
 * shared with any integration_action steps in the same graph) and intersect it
 * with the step's declared allowlist before handing anything to the sandbox.
 * Skipped entirely when the step declares no tools — nothing to validate.
 */
async function allowedCodeTools(step, ctx) {
    const declaredTools = new Set(step.allowedTools || []);
    if (declaredTools.size > 0 && !ctx.allowedToolNames) {
        try {
            const { getIntegrationTools } = require('../integrations/integrationTools');
            const r = await permittedCatalog(ctx, getIntegrationTools, { automationStep: true, lend: true });
            rememberPermittedTools(ctx, r);
        } catch (e) {
            log.warn(`[AutomationRunner] Permission catalog lookup failed (code step): ${/** @type {Error} */ (e).message}`);
            throw new Error('Could not verify your permission for this step\'s tools. The automation has been paused — please re-open it after refreshing your permissions.');
        }
    }
    return ctx.allowedToolNames
        ? new Set([...declaredTools].filter(name => ctx.allowedToolNames.has(name)))
        : declaredTools;
}

/**
 * ctx.integrations: a permitted tool, guarded, dispatched inside the bridge's
 * own capture context and logged. Unguarded, both bridges would bypass the shield
 * entirely: a code step could call any permitted tool, or fetch any URL, with
 * no scan and no ledger row.
 * @param {string} mode
 */
function makeExecuteToolBridge(step, ctx, mode, allowedTools) {
    const { executeTool } = require('../tools/toolDispatcher');
    return async (name, args) => {
        if (!allowedTools.has(name)) return { error: `tool "${name}" not allowed for this step` };
        const { resolveIntegration } = require('../integrations/integrationToolMap');
        const meta = resolveIntegration(name, args || {}, { nextcloudUrl: ctx.nextcloudUrl });
        let guardedCall;
        try {
            guardedCall = await guardOutbound(step, ctx, mode, {
                toolName: name,
                payload: args || {},
                destination: meta && meta.isLocal ? 'internal' : 'external',
                integMeta: meta,
            });
        } catch (err) {
            if (err && err.guardrailBlocked) return { error: /** @type {Error} */ (err).message };
            throw err;
        }
        const t0 = Date.now();
        // Dispatched inside this bridge's own capture context, so the
        // dispatcher's chokepoint sees a probe and leaves the row to
        // the logEgress calls below (one row, with the peers).
        const who = toolIdentity(ctx);
        const call = await captured(() => executeTool(name, guardedCall.payload, {
            userId: who.userId, session: who.session, orgId: who.orgId,
            ...(name.startsWith('cint_') && { scheduled: true }),
            userGroupIds: who.userGroupIds,
            connectionsCallerUserId: ctx.callerOnly ? ctx.callerOnly.userId : null,
            userOrgIds: ctx.userOrgIds || [],
            runScope: ctx.runId ? { runId: ctx.runId, rootRunId: ctx.rootRunId || ctx.runId } : null,
            egress: false,
        }));
        const logged = { toolName: name, toolArgs: guardedCall.payload, probe: call.probe, policy: guardedCall.policy, auditBase: guardedCall.auditBase, mode };
        try {
            if (!call.ok) throw call.error;
            const value = call.value;
            await safety.logEgress({ ...logged, result: value, durationMs: Date.now() - t0 });
            const gOut = await safety.guardToolOutput(value, guardedCall.policy, guardedCall.auditBase, mode, ctx);
            return safety.restoreForRunState(gOut.result, ctx);
        } catch (err) {
            await safety.logEgress({ ...logged, error: err, durationMs: Date.now() - t0 });
            throw err;
        }
    };
}

/**
 * ctx.http: a host on the step's list, guarded (request headers included), sent, logged, and its reply guarded.
 * @param {string} mode
 */
function makeFetchHttpBridge(step, ctx, mode, guard) {
    return async (url, options) => {
        let host = '';
        try { host = new URL(String(url)).hostname; } catch (err) { fallback('core/automationRunner/execCode:makeFetchHttpBridge', err); /* let the sandbox reject it */ }
        const offList = host ? guard.refuseHost(host) : null;
        if (offList) return { error: offList };
        const meta = {
            integration: 'http_request', label: host || 'http',
            server: host ? `https://${host}` : null, direction: 'both',
            dataCategories: 'auto_detected', isLocal: isPrivateHost(host),
        };
        // REQUEST HEADERS are part of the egress. Only {url, body} used
        // to be guarded here while `options` was forwarded to safeFetch
        // verbatim, so anything the sandboxed code put in a header left
        // the platform unscanned, unmasked and unaudited — the exact
        // hole execHttpRequest closes with its guardableHeaders block.
        // `options` arrives JSON-parsed from the isolate, so headers is
        // a plain object; anything else is left alone rather than being
        // silently flattened into one.
        const rawHeaders = options && options.headers;
        const guardableHeaders = (rawHeaders && typeof rawHeaders === 'object' && !Array.isArray(rawHeaders))
            ? rawHeaders : undefined;
        const guardedFetch = await guardOutbound(step, ctx, mode, {
            toolName: 'code_fetch_http',
            payload: { url: shieldPart(String(url)), body: options && options.body, headers: guardableHeaders },
            destination: isPrivateHost(host) ? 'internal' : 'external',
            integMeta: meta,
        });
        const sendUrl = joinShieldedUrl(String(url), guardedFetch.payload.url);
        const t0 = Date.now();
        // What travels is built FROM THE GUARDED RESULT, never from the
        // caller's object — that is the whole point of the guard.
        const sendOptions = { ...(options || {}) };
        if (guardedFetch.payload.body !== undefined) sendOptions.body = guardedFetch.payload.body;
        if (guardableHeaders) sendOptions.headers = guardedFetch.payload.headers || {};
        const call = await captured(() => sandbox().defaultFetchHttp(sendUrl, sendOptions));
        const logged = { toolName: 'code_fetch_http', toolArgs: { url: sendUrl }, probe: call.probe, policy: guardedFetch.policy, auditBase: guardedFetch.auditBase, mode, integMeta: meta };
        let res;
        try {
            if (!call.ok) throw call.error;
            res = call.value;
            await safety.logEgress({ ...logged, result: { ok: true }, durationMs: Date.now() - t0 });
        } catch (err) {
            await safety.logEgress({ ...logged, error: err, durationMs: Date.now() - t0 });
            throw err;
        }
        // The RESPONSE is step output: the sandbox hands it to user code
        // and its return value is written into runState. execHttpRequest
        // has always guarded its reply (egressCoverage pins that
        // contract); this bridge did not, so the same third-party body
        // that a `block` policy stops on an http_request step landed
        // freely in runState via a code step.
        let guardedRes;
        try {
            guardedRes = await safety.guardToolOutput(res, guardedFetch.policy, guardedFetch.auditBase, mode, ctx);
        } catch (err) {
            // The sandbox already speaks `{ error }` — the same shape a
            // refused URL or a blocked tool call comes back as.
            if (err && err.guardrailBlocked) return { error: /** @type {Error} */ (err).message };
            throw err;
        }
        return safety.restoreForRunState(guardedRes.result, ctx);
    };
}

/**
 * Run the step's code in the sandbox. A Cowork plan's script (`isolated`, set by its run copy, never by its author:
 * core/cowork/plan/planRunCopy.mts) runs outside the API process with no bridges at all: a calculation on its inputs.
 * @param {{ inputs: object, rehearsal: boolean, mode: string, allowedTools: unknown, guard: unknown }} run
 */
async function runInSandbox(step, ctx, run) {
    const { inputs, rehearsal, mode, allowedTools, guard } = run;
    if (step.isolated === true) {
        const ran = await sandbox().runCodeIsolated({ code: step.code, inputs, limits: step.limits || {}, mode: rehearsal ? 'test' : 'live', concurrencyKey: ctx.orgId || ctx.userId || null });
        return { ...ran, http: { calls: 0 }, calls: null };
    }
    return sandbox().runCode({
        code: step.code,
        inputs,
        limits: step.limits || {},
        // Fairness unit for the sandbox's concurrency cap (codeSandboxSlots.js).
        concurrencyKey: ctx.orgId || ctx.userId || null,
        // The bridges below are still BUILT in a rehearsal and simply never
        // reached: the sandbox swaps them for recording stubs. Building them
        // anyway keeps the permission re-resolve above on the rehearsal path
        // too, so a dry run still refuses a tool the author has since lost
        // access to — a rehearsal that permits more than the real run would
        // teach exactly the wrong lesson.
        mode: rehearsal ? 'test' : 'live',
        bridges: {
            executeTool: makeExecuteToolBridge(step, ctx, mode, allowedTools),
            allowedTools,
            fetchHttp: makeFetchHttpBridge(step, ctx, mode, guard),
        },
    });
}

/**
 * @param {string} mode
 */
async function execCode(step, ctx, runState, mode) {
    const rehearsal = mode === 'dry_run';
    // A DRY RUN DOES NOT SKIP THE CODE OUTRIGHT. Of every step type, this is
    // the one where skipping teaches nothing: the whole question about a code
    // step is whether the code works, and "code-step skipped in dry-run" is
    // the answer to a question nobody asked. Otherwise the first time the
    // author found out about their typo would be a live run — which is exactly the
    // run a rehearsal exists to save them from.
    //
    // It is also the step type with the broadest reach: ctx.integrations can
    // send mail, ctx.http can POST to any public host, ctx.db writes. So the
    // code RUNS and the outside is stubbed (codeSandbox testBridges): every
    // call is recorded and answered with an obviously-fake value, so the line
    // after it still executes and the author finds out their code throws on
    // line 12 instead of finding out that it "was skipped".
    if (!sandbox().isAvailable()) {
        if (rehearsal) return codeStepSkipped('the sandbox is not installed here');
        throw new Error(`Code step unavailable: ${sandbox().loadError()}`);
    }

    // There is no switch: code steps run wherever the sandbox is installed.
    // No platform flag or per-org `ai_code_execution` beta gates them; the
    // sandbox is the safety boundary.

    // The code's own rules: BLOCK findings stop it, declared parameters get
    // their defaults and types, ctx.http keeps to the host list (codeStepGuard.js).
    const guard = prepareCodeRun(step, resolveInputs(step.inputs || {}, runState, { allowSecrets: false, listAs: 'json' }));
    // Whether anything this code is about to read was invented upstream. Asked
    // BEFORE the run, because the answer is about the data going in, and used
    // only to label the rehearsal's output — see the note where it is attached.
    const syntheticInputs = rehearsal && shared.stepInputsSynthetic(step, runState, ctx);
    const refused = refusalOf(guard, syntheticInputs);
    if (refused) return refused;
    const inputs = guard.inputs;
    refuseDeclaredSecrets(step);
    const allowedTools = await allowedCodeTools(step, ctx);

    const { result, logs, http, calls } = await runInSandbox(step, ctx, { inputs, rehearsal, mode, allowedTools, guard });
    // The sandbox's return value + logs go straight into runState and from
    // there into every downstream node — without an output
    // guard the code step would be a way around the toolOutput scope
    // that execIntegrationAction and execHttpRequest both enforce. Guard, then
    // restore from the run vault so downstream steps still see real values.
    const codePolicy = await safety.resolveAutomationPolicy(ctx);
    const codeAudit = safety.buildAuditBase(ctx, step);
    const guardedCode = await safety.guardToolOutput({ result, logs }, codePolicy, codeAudit, mode, ctx);
    const restoredCode = safety.restoreForRunState(guardedCode.result, ctx) || {};
    return {
        output: {
            result: restoredCode.result,
            logs: restoredCode.logs,
            httpCalls: http.calls,
            // A rehearsal SAYS what it would have done rather than letting a
            // stubbed answer pass for a real one. Without this the run reads
            // as a step that called nothing, which is the same false
            // reassurance the old skip gave, one layer further in.
            //
            // And when the inputs were SYNTHESIZED upstream (a sample
            // fallback, a simulated side effect, a synthetic trigger) it says
            // that too. The code still runs — a syntax error, a null deref or
            // a wrong branch is worth finding whatever the data was — but a
            // throw on a shape the real data would never have had is a false
            // alarm, and a false alarm that reads like a real one is how
            // people learn to ignore the rehearsal. execAi refuses to dispatch
            // at all in this case (dryRunFallback: 'synthetic_input'); here
            // running locally costs nothing and teaches more, so it runs and
            // is labelled instead.
            ...(rehearsal ? {
                _dryRun: true,
                wouldHaveCalled: calls || [],
                ...(syntheticInputs ? { _dryRunSyntheticInputs: true } : {}),
            } : {}),
        },
    };
}

module.exports = { execCode };

/**
 * @typedef {{ id?: string, type?: string, code?: string, allowedHosts?: string[], allowedTools?: string[],
 *   limits?: object, inputs?: Record<string, any> }} CodeStep  a code step as the definition stores it (parsed JSON)
 * @typedef {{ orgId?: string, userId?: string, runId?: string, rootRunId?: string, nextcloudUrl?: string,
 *   callerOnly?: { userId: string }|null, userOrgIds?: string[], allowedToolNames?: Set<string>,
 *   triggerSynthetic?: boolean }} CodeCtx
 * @typedef {{ ok?: boolean, findings?: Array<{ severity?: string }> }} CodeAnalysis  what codeSafety's analyzeCode reports, as far as the refusal split reads it
 */
