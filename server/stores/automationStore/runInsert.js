// @typecheck strict
const crypto = require('node:crypto');
const { runStartId } = require('../../shared/automation/runStartId.mts');
const { HttpError } = require('../../shared/httpErrors');

/**
 * The INSERT of createRun through the given `run(sql, params)`, returning the
 * new id (a store test drives it against an in-process Postgres).
 * @param {(sql: string, params: unknown[]) => Promise<unknown>} runSql
 * @param {import('./runs').CreateRunArgs} args
 */
async function createRunWith(runSql, args) {
    const { automationId, version, userId, triggerKind, triggerPayload, mode = 'live',
        parentRunId = null, rootRunId = null, rootStepId, isTest, startedByUserId,
        callerAgentId, callerConversationId, connectionsMode, runProfile, startRequestId } = args;
    const id = startRequestId && startedByUserId
        ? runStartId(automationId, startedByUserId, startRequestId)
        : crypto.randomUUID();
    // `rootStepId` — the trigger node this run entered through (NULL = the
    // primary trigger). Persisted so a resume after a pause re-enters the SAME
    // entry point; see automation-multi-trigger-2026-09.
    // `isTest` / `startedByUserId` / `callerAgent*` — handoff 5
    // (automation-handoff5-2026-09): a Test-button run of the working copy,
    // who pressed the button, and which agent conversation started the run.
    // `runProfile` — the run's profile (core/automationModel/runProfile.mts),
    // decided once when the run starts; a resume reads it back (profileOfRun).
    await runSql(
        `INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, trigger_payload, mode, status, started_at, parent_run_id, root_run_id, root_step_id,
                                      is_test, started_by_user_id, caller_agent_id, caller_conversation_id, connections_mode, run_profile)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',NOW(),$8,COALESCE($9,$1),$10,$11,$12,$13,$14,$15,$16)`,
        [id, automationId, version, userId, triggerKind, triggerPayload ? JSON.stringify(triggerPayload) : null, mode, parentRunId, rootRunId, rootStepId || null,
            !!isTest, startedByUserId || null, callerAgentId || null, callerConversationId || null,
            connectionsMode === 'caller' ? 'caller' : null,
            runProfile && typeof runProfile === 'object' ? JSON.stringify(runProfile) : null],
    ).catch(error => {
        if (startRequestId && error?.code === '23505') {
            throw new HttpError(409, 'run_start_exists', 'This start has already been recorded. Follow the existing run.');
        }
        throw error;
    });
    return id;
}

module.exports = { createRunWith };
