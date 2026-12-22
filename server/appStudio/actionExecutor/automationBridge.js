// @typecheck
/**
 * App Studio action executor — run_automation (extracted verbatim from
 * actionExecutor.js): the input bridge from viewer form values to automation
 * inputs, the typed app-trigger bridge (declared params, file expansion) and
 * the owner-scoped run itself.
 */

'use strict';

const { actionFile } = require('../actionFileAccess.mts');
const { LIMITS } = require('../componentSpecs');
const { isDurableWait } = require('../../core/automationModel/durableWait.mts');
const log = require('../../telemetry/log');
const { fallback } = require('../../utils/bestEffort');
const { envInt } = require('../../utils/envNumber.mts');

// Hygiene caps on viewer-supplied form values flowing into automation inputs (shared with
// routes/studioAppsRun.js, which also uses them for its own form/var bag sanitization).
const MAX_FIELD_KEY_LEN = 100;
const MAX_INPUT_FIELDS = 100;
const MAPPING_FORMULA = './mappingFormula.mts'; // input mappings of kind `formula`

// ── run_automation (owner-scoped) ───────────────────────────────────

/**
 * Resolve automation inputs from an inputMapping + viewer form values — the
 * ONLY bridge between the two. The SINGLE implementation shared by the /run
 * bridge (routes/studioAppsRun.js) and the run_automation sequence step here
 * (formerly two diverging copies; the stricter caps of the two won):
 *
 *   'static' → the author-authored literal, passed through.
 *   'field'  → one primitive pulled from formValues (objects/arrays throw a
 *              400 — the author mapped a scalar param). Strings are capped to
 *              LIMITS.MAX_STRING.
 *   omitted/empty mapping → ALL primitive form fields (the
 *              omitted-mapping-means-all-fields contract), capped at
 *              MAX_INPUT_FIELDS entries; non-primitives dropped silently.
 *
 * Keys longer than MAX_FIELD_KEY_LEN and unknown mapping kinds are dropped
 * silently — the validator rejects them at save time; a stale definition
 * shouldn't 500 here.
 */
function resolveInputs(inputMapping, formValues, evalFormula) {
    const values = (formValues && typeof formValues === 'object' && !Array.isArray(formValues)) ? formValues : {};
    const mapping = (inputMapping && typeof inputMapping === 'object' && !Array.isArray(inputMapping)) ? inputMapping : null;
    const inputs = {};

    const capString = (v) => (typeof v === 'string' ? v.slice(0, LIMITS.MAX_STRING) : v);

    if (mapping && Object.keys(mapping).length > 0) {
        for (const [param, m] of Object.entries(mapping)) {
            if (!m || typeof m !== 'object' || param.length > MAX_FIELD_KEY_LEN) continue;
            if (m.kind === 'static') {
                inputs[param] = m.value;
            } else if (m.kind === 'field') {
                const v = values[m.name];
                if (v === undefined || v === null) continue;
                const t = typeof v;
                if (t !== 'string' && t !== 'number' && t !== 'boolean') {
                    const err = new Error(`Field "${m.name}" must be a string, number or boolean`);
                    err.status = 400;
                    throw err;
                }
                inputs[param] = capString(v);
            } else if (m.kind === 'formula') require(MAPPING_FORMULA).putFormulaInput(inputs, param, m, evalFormula, capString); // since 3
        }
        return inputs;
    }

    // No mapping → all primitive form fields, non-primitives dropped silently.
    let count = 0;
    for (const [k, v] of Object.entries(values)) {
        if (count >= MAX_INPUT_FIELDS) break;
        if (k.length > MAX_FIELD_KEY_LEN) continue;
        const t = typeof v;
        if (v === null || (t !== 'string' && t !== 'number' && t !== 'boolean')) continue;
        inputs[k] = capString(v);
        count++;
    }
    return inputs;
}

// ── App-trigger typed bridge ────────────────────────────────────────

/** True when the target automation's PRIMARY trigger is an app trigger. */
function isAppTriggerAutomation(automation) {
    return require('../../core/automationModel/appTriggerContract').isAppTriggerDefinition(automation?.definition);
}

// Lifetime of the signed download URL handed to the automation for a `file`
// input. Long/paused runs (approvals) should fetch files early in the flow.
const FILE_URL_TTL_S = envInt('STUDIO_APP_FILE_URL_TTL_S', 3600, { min: 1 });

// A file param's expanded runtime value. mime/size ALWAYS come from the
// attachment LEDGER (never the client); `name` is the client's display name,
// sanitized. The url is an HMAC-signed, time-limited download the automation's
// steps (http_request / transcribe_audio / upload tools) can fetch — minted by
// tempDownloadUrl.generateTempDownloadUrl, which works in S3 and local-disk modes.
async function expandFileInput(param, descriptor, app, ctx, model) {
    /**
     * @param {string} msg
     */
    const fail = (msg) => {
        const err = new Error(`Input "${param.name}" ${msg}`);
        err.status = 400;
        return err;
    };
    const attachment = await actionFile(app, descriptor.fileId, ctx, model);
    // Owner-scoped lookup: a fileId from another app/owner resolves null.
    if (!attachment) throw fail('references a file that was not uploaded to this app');
    if (!attachment.scanned || attachment.quarantined) throw fail('references a file that has not passed the malware scan');

    const storageStore = require('../../stores/storageStore');
    const { generateTempDownloadUrl } = require('../../utils/tempDownloadUrl');
    const key = storageStore.buildStudioAppAttachmentKey(app.userId, app.id, attachment.sha256, attachment.id);
    const url = generateTempDownloadUrl(key, FILE_URL_TTL_S);

    const rawName = typeof descriptor.name === 'string' && descriptor.name.trim()
        ? descriptor.name.trim()
        : `attachment_${attachment.sha256.slice(0, 8)}`;
    return {
        fileId: attachment.id,
        name: rawName.slice(0, 200),
        mime: attachment.mimeType,
        size: attachment.size,
        url,
    };
}

/**
 * Resolve + validate the inputs for an APP-TRIGGER automation against its
 * declared `trigger.params` (contract: automation/appTriggerContract.js).
 * Unlike resolveInputs (the legacy primitive-only bridge, untouched), the
 * DECLARED CONTRACT is authoritative:
 *
 *   • per param: mapping 'static' → literal, 'field' → formValues[name];
 *     with NO mapping the param's own name indexes formValues (identity).
 *     Extra form fields that aren't declared params are never forwarded.
 *   • required params must be present — one 400 lists ALL missing names.
 *   • every value is type-checked/coerced (arrays/objects/JSON strings ok);
 *     `file` descriptors are verified against the attachment ledger and
 *     expanded to { fileId, name, mime, size, url }.
 *
 * Returns the FLAT validated inputs object (param names can't start with "_",
 * so the caller's audit keys can never be shadowed). Throws err.status=400
 * with a client-safe message on any violation.
 *
 * @param {{ definition?: unknown } | null | undefined} automation
 * @param {unknown} inputMapping @param {unknown} formValues
 * @param {{ app: unknown, ctx?: import('./shared').ExecCtx, model?: unknown, evalFormula?: (expr: string) => unknown }} deps  evalFormula works out a `formula` mapping (a step has one)
 */
async function resolveAppTriggerInputs(automation, inputMapping, formValues, { app, ctx, model, evalFormula }) {
    const contract = require('../../core/automationModel/appTriggerContract');
    const params = contract.appTriggerParams(automation?.definition);
    const values = (formValues && typeof formValues === 'object' && !Array.isArray(formValues)) ? formValues : {};
    const mapping = (inputMapping && typeof inputMapping === 'object' && !Array.isArray(inputMapping)) ? inputMapping : null;

    const rawFor = (param) => {
        const m = mapping ? mapping[param.name] : null;
        if (m && typeof m === 'object') {
            if (m.kind === 'static') return m.value;
            if (m.kind === 'field') return values[m.name];
            if (m.kind === 'formula') return require(MAPPING_FORMULA).formulaValue(m, evalFormula); // since 3: worked out on the server
            return undefined; // unknown mapping kind — validator rejects at save time
        }
        return values[param.name]; // identity mapping by declared name
    };

    // Absent = not provided at all, or an empty form field. An unfilled input
    // of ANY type reads as '' from the form layer, so '' is uniformly "missing"
    // (an optional param is then simply omitted from the payload).
    const isMissing = (v) => v === undefined || v === null || v === '';

    const missing = params.filter((p) => p.required && isMissing(rawFor(p)));
    if (missing.length > 0) {
        const err = new Error(`Missing required input${missing.length > 1 ? 's' : ''}: ${missing.map((p) => p.name).join(', ')}`);
        err.status = 400;
        throw err;
    }

    const inputs = {};
    for (const param of params) {
        const raw = rawFor(param);
        if (isMissing(raw)) continue; // optional + absent
        const checked = contract.checkInputValue(param.type, raw);
        if (!checked.ok) {
            const err = new Error(`Input "${param.name}" ${checked.error}`);
            err.status = 400;
            throw err;
        }
        inputs[param.name] = checked.isFile
            ? await expandFileInput(param, checked.descriptor, app, ctx, model)
            : checked.value;
    }
    return inputs;
}

/**
 * The automation's final value for the app's actionResult bindings — the SINGLE
 * implementation shared with routes/studioAppsRun.js (run + poll endpoints).
 *
 * executeAutomation resolves with the persisted run ROW, which carries no
 * output column (the engine's `lastOutput` never leaves runGraph), so
 * `run.output` is undefined on every normal path. Mirror the engine's
 * lastOutput contract instead: the output of the last executed TOP-LEVEL
 * step (child rows of loops/layers are skipped via parentStepId, and a `wait`
 * is never an answer — runDag defers waits to the end of a fan-out). Step
 * outputs are already redacted + truncated by recordRunStep, so this leaks
 * nothing the executions UI doesn't already show the run's owner.
 */
/**
 * Step types that are never a run's ANSWER.
 *
 *   trigger  — the input, not the result
 *   wait     — `{ waitedSeconds: 120 }` is bookkeeping (and runDag defers a
 *              wait to the end of a fan-out, which is what made it a candidate)
 *   return_to_app — its output is not data at all: it is the INSTRUCTION SET
 *              for the app (`_appEffects`). A return_to_app is by construction
 *              the LAST top-level step of the run, so without this line every
 *              existing `actionResult` binding in every app would silently stop
 *              reading the automation's data and start reading the effects object
 *              the moment someone added a return step. The effects travel in
 *              their own field — see deriveAppEffects below.
 *
 * Listed by hand rather than derived, for the reason DATATABLE_WRITE_OPS is:
 * a type added later must not become "the answer" by default.
 */
const NON_ANSWER_STEP_TYPES = new Set(['trigger', 'wait', 'return_to_app']);

/**
 * ONE pass over a run's steps, two answers: the value the app's actionResult
 * bindings read, and the instructions a `return_to_app` step left for the app.
 *
 * Both callers (routes/studioAppsRun's run + poll endpoints, and the
 * run_automation sequence step below) need both, and the run-step read is the
 * expensive half — so it happens once.
 */
/**
 * Is this run row a TOP-LEVEL step of the main graph?
 *
 * Two fields, because the runner has two ways of nesting and they set different things:
 *
 *   parentStepId  set by execCallLayer/execCallBlock ('cl1/out' → 'cl1').
 *   branchIndex   set by execParallel: it runs the branch WITH
 *                 `recordSteps:true` and leaves `ctx.stepRecord` untouched, so
 *                 `parentStepId` stays NULL there. On `parentStepId` alone, a step
 *                 in a parallel branch would count as top-level.
 *
 * (A loop body yields no rows at all: execLoop runs it with `recordSteps:false`.
 * So there is nothing to recognise here. The validator has refused a
 * `return_to_app` there hard since P4, see validate/constants.js NESTED_FORBIDDEN_RULES.)
 */
function isTopLevelRow(s) {
    return !s.parentStepId && (s.branchIndex === null || s.branchIndex === undefined);
}

async function deriveRunOutcome(run) {
    if (!run) return { output: null, appEffects: null };
    if (run.output !== undefined) return { output: run.output ?? null, appEffects: null };
    if (run.status !== 'success') return { output: null, appEffects: null };
    try {
        const automationStore = require('../../stores/automationStore');
        const { isTruncatedOutput } = require('../../stores/automationStore/payloadTruncation');
        const { withFullOutput } = require('../../core/automationRunner/replaySeeding');
        const steps = await automationStore.getRunSteps(run.id);
        let output = null;
        let outputTooLarge = false;
        for (let i = steps.length - 1; i >= 0; i--) {
            let s = steps[i];
            // DELIBERATELY only `parentStepId`, not isTopLevelRow: which row the
            // `actionResult` bindings of EVERY existing app read is not something to shift
            // in passing. That scan stays byte-identical.
            if (!s.parentStepId && !NON_ANSWER_STEP_TYPES.has(s.stepType)) {
                // An answer over 256 KB is persisted as the truncation sentinel,
                // with the full (already redacted) copy kept beside the row. The
                // app must get that copy, not `{ __truncated__, … }`: every
                // actionResult path into the sentinel resolved to nothing, so a
                // list stayed empty exactly when the data got big. Without a
                // copy (larger than the copy limit) the app is told, not handed
                // the sentinel as data.
                if (isTruncatedOutput(s.output)) {
                    s = await withFullOutput(s);
                    if (isTruncatedOutput(s.output)) {
                        outputTooLarge = true;
                        log.warn(`[ActionExecutor] run ${run.id}: the answer of step ${s.stepId} was too large to keep in full; the app gets no output`);
                        break;
                    }
                }
                output = s.output ?? null;
                break;
            }
        }
        // The LAST top-level return_to_app wins: an automation may carry one per
        // branch, and only one ran.
        //
        // Nested rows do not count, and that is a STRICTER requirement here than in the
        // output scan above. A `return_to_app` should never be nested anywhere: the
        // validator refuses it in a flowlet/Step (`layer.return_to_app_forbidden`) and in a
        // loop body or parallel branch (`return_to_app.nested_forbidden`). But a definition
        // saved before those rules, or written by hand, still comes through here. And in a
        // parallel branch that is not harmless: the app would get "we are done, go there"
        // while the other branches and everything after the parallel still run. Hence
        // isTopLevelRow, which ALSO looks at branchIndex.
        let appEffects = null;
        for (let i = steps.length - 1; i >= 0; i--) {
            const s = steps[i];
            if (!isTopLevelRow(s) || s.stepType !== 'return_to_app') continue;
            const eff = s.output && typeof s.output === 'object' ? s.output._appEffects : null;
            if (eff && typeof eff === 'object' && !Array.isArray(eff)) appEffects = eff;
            break;
        }
        return { output, appEffects, ...(outputTooLarge ? { outputTooLarge: true } : {}) };
    } catch (e) {
        // A FAILED READ IS NOT "NO INSTRUCTIONS".
        //
        // Without `effectsUnknown` this answer is byte-identical to that of an automation
        // without a return step: runBody then simply omits `_appEffects`, and the visitor sees
        // nothing happen (no toast, no navigation, no trace). For `output` that was existing
        // behaviour; since P4 a NEW promise hangs on that same silent branch, and it must not
        // vanish in the same silence. The flag travels to the app, which says something about
        // it instead of doing nothing.
        log.error(`[ActionExecutor] output derivation failed for run ${run?.id}: ${/** @type {Error} */ (e).message}`);
        return { output: null, appEffects: null, effectsUnknown: true };
    }
}

async function deriveFinalOutput(run) {
    return (await deriveRunOutcome(run)).output;
}

async function runAutomationStep(app, step, ctx, model) {
    require('../../utils/testWorld.mts').refuseInTestWorld('automation'); // a saved app test records it, never starts it
    const automationId = (typeof step.automationId === 'string' && step.automationId) ? step.automationId : null;
    if (!automationId) return { ok: false, error: 'Automation not found' };

    const automationStore = require('../../stores/automationStore');
    // The LIVE definition (handoff 5): the app button's typed inputs are read
    // from the same copy the run will execute.
    const { automationForRun } = require('../../core/automationRunner/definitionForRun');
    const automation = automationForRun(await automationStore.getAutomation(automationId), { mode: 'live' });
    if (!automation) return { ok: false, error: 'Automation not found' };
    // Owner-ownership check — a post-wiring transfer must never let the app run
    // someone else's automation acts-as-owner.
    if (automation.userId !== app.userId) {
        return { ok: false, error: 'Automation does not belong to the app owner' };
    }

    // app_trigger targets get the TYPED bridge (declared params, flat payload
    // → trigger.output.<name>); everything else keeps the legacy primitive-only
    // `inputs` nesting byte-identical. `triggerKind: 'studio_app'` stays the
    // runtime label in both cases — `app_trigger` is the DEFINITION's kind.
    const audit = { _viewerUserId: ctx.viewerId ?? null, _studioAppId: app.id, _stepKind: 'run_automation' };
    const triggerPayload = isAppTriggerAutomation(automation)
        ? { ...(await resolveAppTriggerInputs(automation, step.inputMapping, ctx.formValues, { app, ctx, model, evalFormula: require(MAPPING_FORMULA).formulaEvaluator(ctx) })), ...audit }
        : { inputs: resolveInputs(step.inputMapping, ctx.formValues, require(MAPPING_FORMULA).formulaEvaluator(ctx)), ...audit };
    const runner = require('../../core/automationRunner');
    const run = await runner.executeAutomation(automation, {
        triggerKind: 'studio_app',
        triggerPayload,
        mode: 'live',
        // The signed-in viewer pressing the button, from the server-side context.
        startedByUserId: ctx.viewerId ?? null,
    });

    if (run && run.status === 'cancelled' && /already running/i.test(run.error || '')) {
        return { ok: true, result: { runId: run.id, status: 'skipped', output: null } };
    }
    // A sequence can branch on a wait's status. Keep all intermediate data private.
    if (run && isDurableWait(run.status)) return { ok: true, result: { runId: run.id, status: run.status, output: null } };
    // A human approval also has a handle the app can store.
    if (run && run.status === 'awaiting_approval') {
        let approvalId = null;
        if (run.awaitingStepId) {
            approvalId = (await automationStore.getApprovalForRunStep(run.id, run.awaitingStepId, { pendingOnly: true })
                .catch((e) => fallback('appStudio/actionExecutor/automationBridge:runAutomationStep', e, null)))?.id || null;
        }
        return { ok: true, result: { runId: run.id, status: 'awaiting_approval', approvalId, output: null } };
    }
    const { output, appEffects } = await deriveRunOutcome(run);
    if (run && run.status && run.status !== 'success') {
        return { ok: false, error: run.error || 'The automation did not finish successfully', result: { runId: run.id, status: run.status, output } };
    }
    // `_appEffects` rides on the STEP result too, not only on the v1 /run
    // response. Without this line a return_to_app worked on a bare
    // run_automation action and did nothing at all inside a sequence — the
    // same half-covered shape that made send_email a silent no-op.
    return { ok: true, result: { runId: run?.id ?? null, status: run?.status ?? null, output, ...(appEffects ? { _appEffects: appEffects } : {}) } };
}

module.exports = {
    MAX_FIELD_KEY_LEN,
    MAX_INPUT_FIELDS,
    resolveInputs,
    isAppTriggerAutomation,
    resolveAppTriggerInputs,
    deriveFinalOutput,
    deriveRunOutcome,
    runAutomationStep,
};
