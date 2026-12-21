// @typecheck
const { JOURNEY_RUN_IDS, journeyTimelineSteps } = require('./journeyScope.mts');
const { initDB, run, getOne, getAll } = require('./core');
const { rowToRun, rowToRunStep } = require('./rowMappers');
const { redactorFor, persistedInputOf, stripNulDeep } = require('./persistedInput.mts');
const { persistableOutput } = require('./runFullOutputs');
const { persistableBindingWarnings } = require('./bindingWarnings');
const log = require('../../telemetry/log');
const { storedSkipReason } = require('../../shared/automation/stepSkips.mts');

async function recordRunStep(args) {
    await initDB();
    return recordRunStepWith(run, args);
}

/**
 * recordRunStep's body over an injected `run(sql, params)`, so a test can put
 * its real SQL against an in-process Postgres without mocking the store's db.
 */
async function recordRunStepWith(run, { runId, stepId, parentStepId = null, stepType, attempts = 1, status, startedAt, finishedAt, input, output, error, errorClass = null, branchIndex = null, piiSummary = null, secretValues = [], publicValues = [], toolName = null, toolsWithheld = null, errorInfo = null, bindingWarnings = null, identityUserId = null, verdict = null, skippedReason = null }) {
    if (!runId || !stepId) {
        // Defensive: NOT NULL columns; skip rather than crash the whole run.
        log.warn(`[AutomationStore] recordRunStep called with null runId/stepId — skipping (runId=${runId}, stepId=${stepId})`);
        return;
    }
    // WS5.2 — this is the single persistence chokepoint for step payloads:
    // redact secrets BEFORE truncation so the truncation head sample is
    // already clean, then cap payload size. In-memory runState stays raw.
    // An OUTPUT over the cap keeps a full copy beside the row (BFSF-435,
    // runFullOutputs.persistableOutput): a resume rebuilds runState from these
    // rows, and the sentinel alone left the step as a silent hole.
    // Exempt known public-identifier fields for this tool (e.g. a Nextcloud
    // Talk room `token`) from the key-name redaction — they're not credentials
    // and downstream steps need them. Secret shapes/values are still masked.
    // The masking pass and the input form come from ./persistedInput.mts: a replay that looks a recorded read up by
    // its input computes the same form (core/automationRunner/recordedReads.mts). NUL bytes can't live in jsonb/text
    // columns (stripNulDeep says why it walks the raw value).
    const redact = redactorFor({ secretValues, publicValues, toolName });
    const inputJson = input != null ? JSON.stringify(persistedInputOf(input, { secretValues, publicValues, toolName })) : null;
    // A kb_query_log step's output holds decrypted KB log text: the stored copy is emptied of it,
    // or the run history would outlive the log's retention and erasure.
    const storedOutput = stepType === 'kb_query_log' ? require('../kb/queryLog/redact.mts').redactLogStepOutput(output) : output;
    const outputValue = output != null
        ? await persistableOutput({ value: redact(storedOutput), ref: { runId, stepId, attempts }, clean: stripNulDeep })
        : null;
    const outputJson = outputValue != null ? JSON.stringify(stripNulDeep(outputValue)) : null;
    const errorText = error ? String(redact(String(error))).replace(/\u0000/g, '') : null;
    // parent_step_id is set on INSERT only (deliberately absent from the
    // conflict-update list): a step's nesting parent is fixed by the graph
    // shape at dispatch time and never changes across attempt upserts.
    // pii_summary is aggregate metadata (category/group COUNTS — see
    // safety.buildPiiSummary), never detected values, so it needs neither
    // redaction nor truncation. Its own column keeps it clear of the 256 KB
    // output truncation and out of the bindable output namespace.
    const piiJson = piiSummary != null ? JSON.stringify(piiSummary) : null;
    // Handoff 5: tools an agent step was not given, and the structured error
    // ({ code, settingKey, fixes }). toolsWithheld is metadata: no redaction
    // pass. errorInfo is NOT: its `technical` is the raw message and its
    // params quote the step's settings, so it gets the same pass as `error`.
    const withheldJson = toolsWithheld != null ? JSON.stringify(toolsWithheld) : null;
    const errorInfoJson = errorInfo != null ? JSON.stringify(stripNulDeep(redact(errorInfo))) : null;
    // The mappings that found nothing while the step ran (bindingWarnings.js):
    // paths and names, never the data, but a formula's text can quote a
    // literal, so the same redaction pass as `error`. Null when none missed.
    const warnings = persistableBindingWarnings(bindingWarnings, { clean: (v) => stripNulDeep(redact(v)) });
    const warningsJson = warnings ? JSON.stringify(warnings) : null;
    // Check cross-worker cancellation as part of opening the step. The
    // dispatcher's check after this write still catches a concurrent stop.
    const values = '$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20';
    const insert = status === 'running'
        ? 'SELECT ' + values + ' WHERE NOT EXISTS (SELECT 1 FROM automation_runs WHERE id = $1 AND cancel_requested IS TRUE)'
        : 'VALUES (' + values + ')';
    const result = await run(
        `INSERT INTO automation_run_steps (run_id, step_id, parent_step_id, step_type, attempts, status, started_at, finished_at, input_json, output_json, error, error_class, branch_index, pii_summary, tools_withheld, error_info, binding_warnings, identity_user_id, verdict, skipped_reason)
         ${insert}
         ON CONFLICT (run_id, step_id, attempts) DO UPDATE SET
            status = EXCLUDED.status,
            skipped_reason = EXCLUDED.skipped_reason,
            finished_at = EXCLUDED.finished_at,
            -- COALESCE, not a plain overwrite: the engine pre-inserts a
            -- 'running' row with no input so the form's progress trail has
            -- something to read, and that null must not erase the real input
            -- the completing upsert wrote (or, in the other order, be written
            -- over it). Every step of every run went input-less for a day
            -- because this line was missing.
            input_json = COALESCE(EXCLUDED.input_json, automation_run_steps.input_json),
            output_json = EXCLUDED.output_json,
            error = EXCLUDED.error,
            error_class = EXCLUDED.error_class,
            branch_index = EXCLUDED.branch_index,
            pii_summary = EXCLUDED.pii_summary,
            -- COALESCE like input_json: a later upsert that does not know
            -- about these (runDag flipping a row to handled_error) must not
            -- erase what the step recorded.
            tools_withheld = COALESCE(EXCLUDED.tools_withheld, automation_run_steps.tools_withheld),
            error_info = COALESCE(EXCLUDED.error_info, automation_run_steps.error_info),
            binding_warnings = COALESCE(EXCLUDED.binding_warnings, automation_run_steps.binding_warnings),
            identity_user_id = COALESCE(EXCLUDED.identity_user_id, automation_run_steps.identity_user_id),
            verdict = COALESCE(EXCLUDED.verdict, automation_run_steps.verdict)`,
        [
            runId, stepId, parentStepId || null, stepType, attempts, status,
            startedAt || null, finishedAt || null,
            inputJson,
            outputJson,
            errorText,
            errorClass || null,
            branchIndex,
            piiJson,
            withheldJson,
            errorInfoJson,
            warningsJson,
            identityUserId || null,
            // An AI step's verdict (core/automationRunner/aiStepVerdict.mts): an outcome code and one sentence,
            // redacted like `error`.
            verdict != null ? JSON.stringify(stripNulDeep(redact(verdict))) : null,
            storedSkipReason(status, skippedReason, stepType),
        ],
    );
    if (status === 'running' && result?.rowCount === 0) return false;
}

async function getRunSteps(runId) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM automation_run_steps WHERE run_id = $1 ORDER BY started_at NULLS LAST, step_id, attempts',
        [runId],
    );
    return rows.map(rowToRunStep);
}

/**
 * Every leg of one journey, oldest first — the run itself plus anything that
 * continued it after a form or approval pause. Pass any leg's id; the root is
 * resolved from it.
 */
async function getRunsInChain(runId) {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM automation_runs
          WHERE id IN (${JOURNEY_RUN_IDS})
          ORDER BY started_at ASC NULLS FIRST, id ASC`,
        [runId],
    );
    return rows.map(rowToRun);
}

/**
 * The journey's step rows as ONE timeline.
 *
 * A leg only records the steps it dispatched LIVE — everything before its
 * resume boundary is replayed, not re-recorded — so reading a single leg shows
 * holes where the earlier pages ran. Concatenating oldest-leg-first fills them,
 * and when the same step_id appears twice (the paused step is re-recorded on
 * the leg that answered it) the LATER leg wins. Same precedence resumeFromStep
 * uses when it rebuilds runState from the ancestor chain.
 */
async function getRunStepsForChain(runId) {
    await initDB();
    const rows = await getAll(
        `SELECT s.* FROM automation_run_steps s
           JOIN automation_runs r ON r.id = s.run_id
          WHERE r.id IN (${JOURNEY_RUN_IDS})
          ORDER BY r.started_at ASC NULLS FIRST, r.id ASC, s.started_at NULLS LAST, s.step_id, s.attempts`,
        [runId],
    );
    return journeyTimelineSteps(rows).map(rowToRunStep);
}

/**
 * The NEWEST leg of `runId`'s journey — the one carrying its current state,
 * whether that is running, paused or terminal. For a run that was never paused
 * this is the run itself.
 *
 * This is what a public form's poll must read: a resume hands off to a child
 * run, so the run the form SESSION points at may already be a finished handoff
 * while the work continues elsewhere.
 */
async function getLatestRunInChain(runId) {
    await initDB();
    const row = await getOne(
        `SELECT * FROM automation_runs
          WHERE id IN (${JOURNEY_RUN_IDS})
          ORDER BY started_at DESC NULLS LAST, id DESC
          LIMIT 1`,
        [runId],
    );
    return rowToRun(row);
}

/**
 * Step rows for SEVERAL runs in one query — the replay seeding's loader
 * (BFSF-359).
 *
 * runPartial rebuilds a step's upstream from the last REPLAY_RUN_WINDOW runs.
 * Doing that with getRunSteps() is N+1, and `SELECT *` drags ten runs' worth of
 * input_json across the wire so the seeding can read six columns — on an
 * API-heavy automation that is most of the "several seconds" a single ▶ Execute
 * costs.
 *
 * Only a flowlet call carries its input: a partial run inside it needs
 * the exact mapped values from that call site. Other inputs and PII
 * summaries stay out of this projection. Use getRunSteps for full rows.
 *
 * Ordering matches getRunSteps within each run (attempts ASC last), because the
 * seeding relies on a later attempt overwriting an earlier one.
 */
async function getRunStepsForRuns(runIds) {
    await initDB();
    const ids = (Array.isArray(runIds) ? runIds : []).filter(Boolean);
    if (!ids.length) return [];
    const rows = await getAll(
        `SELECT run_id, step_id, parent_step_id, step_type, attempts, status,
                started_at, finished_at, output_json, error, error_class, branch_index,
                CASE WHEN step_type = 'call_layer' THEN input_json END AS input_json
           FROM automation_run_steps
          WHERE run_id = ANY($1)
          ORDER BY run_id, started_at NULLS LAST, step_id, attempts`,
        [ids],
    );
    return rows.map(rowToRunStep);
}

/**
 * The exact parents needed to continue a paused step, without loading a
 * trigger payload per page. A retry's parent may be outside its current
 * journey. UNION keeps a broken cycle finite. The runner checks that the
 * returned links form an unbroken, readable path before fetching values.
 * @param {string} id
 * @param {string|null} [boundary] Last run whose steps belong to this replay.
 * @param {string[]} [seedIds] Exact runs that supplied a partial execution's inputs.
 */
async function getRunAncestry(id, boundary = null, seedIds = []) {
    await initDB();
    const rows = await getAll(
        `WITH RECURSIVE parents AS (
             SELECT id, parent_run_id, automation_id, user_id, started_by_user_id, connections_mode, mode
               FROM automation_runs WHERE id = $1
             UNION
             SELECT p.id, p.parent_run_id, p.automation_id, p.user_id, p.started_by_user_id, p.connections_mode, p.mode
               FROM automation_runs p
               JOIN parents c ON p.id = c.parent_run_id AND c.id IS DISTINCT FROM $2::text
                AND p.automation_id = c.automation_id AND p.user_id = c.user_id
         ) SELECT * FROM parents
           UNION
           SELECT s.id, s.parent_run_id, s.automation_id, s.user_id, s.started_by_user_id, s.connections_mode, s.mode
             FROM automation_runs s
             JOIN parents p ON p.id = $1 AND s.automation_id = p.automation_id AND s.user_id = p.user_id
            WHERE s.id = ANY($3::text[])`, [id, boundary, seedIds]);
    return rows.map(rowToRun);
}

module.exports = { getRunAncestry, recordRunStep, recordRunStepWith, getRunSteps, getRunsInChain, getRunStepsForChain, getLatestRunInChain, getRunStepsForRuns };
