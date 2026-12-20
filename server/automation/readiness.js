// @typecheck
/**
 * "Ready to activate?" (Studio → Automations handoff 5, settings page): the
 * checklist beside the settings, answered from the same rules the server
 * enforces when somebody presses Activate or "Make vN live".
 *
 *   stepsComplete  the working copy passes the definition checks at the
 *                  activation stage (validateDefinition, the pure pass) and no
 *                  step serves hand-written sample data (the pinned-sample
 *                  refusal in routes/automation/activate.js). `issues` counts
 *                  both. The database-backed checks activation adds on top
 *                  (the owner's tool, agent and knowledge-base catalogs) are
 *                  not run here: this is a checklist, activation stays the gate.
 *   lastTest       the newest finished test run of the automation (the Test button
 *                  or a dry run), or null. Advice, not a gate.
 *   aiAct          the AI Act check (automation/aiActCheck.js). Gates only when
 *                  the organisation has the compliance hub licence.
 *   description    the automation has a description. Recommended, not a gate.
 *   canActivate    what the server would let through: the steps and the AI Act
 *                  check. The test run and the description do not block.
 *
 * Pure: the caller hands in the automation, the validator result, the runs and
 * the AI Act state.
 */

'use strict';

const { collectPinnedNodes } = require('./portability');

/** Run statuses that are still going; a test that is still running has no verdict yet. */
const UNFINISHED = new Set(['running', 'queued', 'pending', 'awaiting_approval', 'awaiting_input', 'awaiting_form', 'awaiting_time', 'awaiting_callback', 'awaiting_confirm', 'paused']);

function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/** A run the builder started to try the automation: the Test button (isTest) or a dry run. */
function isTestRun(run) {
    return !!run && (run.isTest === true || run.mode === 'dry_run')
        && run.triggerKind !== 'manual_step' && run.profile?.origin !== 'builder_step' && !run.profile?.stopAfterStepId;
}

/** The newest finished test run, from a newest-first list. */
function lastTestOf(runs) {
    for (const r of Array.isArray(runs) ? runs : []) {
        if (!isTestRun(r) || UNFINISHED.has(r.status)) continue;
        const status = r.status === 'success' && r.outcome?.code === 'partial' ? 'partial' : r.status;
        return {
            ok: status === 'success',
            at: r.finishedAt || r.startedAt || null,
            runId: r.id,
            status,
            version: r.version ?? null,
        };
    }
    return null;
}

/** Pin issues use the same path notation as the validator so Studio
 * can take the user to the right step, including inside a flowlet.
 * @param {{id?: string | null, layerKey?: string | null, kind?: string}} pin */
function pinPath(pin) {
    if (!pin.id) return null;
    const graph = pin.layerKey ? `layers.${pin.layerKey}.` : '';
    const collection = pin.kind === 'trigger' ? 'triggers' : 'steps';
    return `${graph}${collection}[${pin.id}].pinnedOutput`;
}

/**
 * The steps half: validator errors plus hand-written pinned samples.
 * `validation` is validateDefinition's result for the working copy.
 */
function stepsCompleteOf(definition, validation) {
    const errors = Array.isArray(validation?.errors) ? validation.errors : [];
    let edited = [];
    try { edited = collectPinnedNodes(isObject(definition) ? definition : {}).filter(p => p.pinnedSource === 'edited'); }
    catch { edited = []; }
    const issues = errors.length + edited.length;
    const first = errors[0]
        ? { code: errors[0].code, path: errors[0].path ?? null, message: errors[0].message }
        : edited[0]
            ? { code: 'pin.edited_sample_blocks_activation', path: pinPath(edited[0]), message: `Step "${edited[0].id || '(no id)'}" serves sample data you wrote by hand instead of running.` }
            : null;
    return { ok: issues === 0, issues, firstIssue: first };
}

/**
 * @param {{
 *   automation: { definition?: unknown, description?: unknown, version?: number | null, [key: string]: unknown } | null | undefined,
 *   validation: { ok: boolean, errors?: any[] },
 *   runs?: any[],
 *   aiAct: { required: boolean, status: string, expiresAt: string|null, outcome?: string|null, attestedAt?: string|null },
 * }} input
 */
function computeReadiness({ automation, validation, runs = [], aiAct }) {
    const a = automation || {};
    const stepsComplete = stepsCompleteOf(a.definition, validation);
    const lastTest = lastTestOf(runs);
    const ai = aiAct || { required: false, status: 'not_required', expiresAt: null };
    const aiOk = !ai.required || ai.status === 'valid';
    const description = { ok: typeof a.description === 'string' && a.description.trim().length > 0 };
    return {
        version: a.version ?? null,
        stepsComplete,
        lastTest,
        aiAct: {
            required: !!ai.required,
            status: ai.status,
            expiresAt: ai.expiresAt ?? null,
            outcome: ai.outcome ?? null,
            attestedAt: ai.attestedAt ?? null,
        },
        description,
        canActivate: stepsComplete.ok && aiOk,
    };
}

module.exports = { unfinishedTestStatuses: Object.freeze([...UNFINISHED]), computeReadiness, lastTestOf, stepsCompleteOf, isTestRun };
