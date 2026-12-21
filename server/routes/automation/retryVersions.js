// @typecheck strict
'use strict';

/**
 * Version retries use server-owned snapshots. The client can select one
 * of two reviewed versions but cannot submit a graph or change the input.
 * A managed stage must always go through release controls.
 */
const { z } = require('../../utils/zod');
const { bodyOf } = require('../../core/http/schemaParts');
const { HttpError } = require('../../core/http/errors');
const { isManagedAutomation } = require('../../core/automationRunner/stageVars');
const { matchingTrigger } = require('../../core/automationRunner/selectedEntry.mts');
const { definitionForRun, withWorkingSettings } = require('../../core/automationRunner/definitionForRun');
const { replayFacts } = require('../../core/automationModel/runProfile.mts');
const { canonicalHash } = require('../../core/automationRunner/recordedReads.mts');
const { startCapped } = require('../../core/automationRunner/startCapped.mts');
const { matchesPlan, wholeRunEffects } = require('../../core/automationRunner/partialRunPlan');
const { assertStartAccess } = require('../../usecases/automation/runStart.mts');
const { roleSatisfies } = require('../../automation/access');
const { answersFromRun } = require('./dryRunAnswers.mts');
const store = require('../../stores/automationStore');
const { Respond } = require('./runSchemas');

const previewId = z.string().min(1).max(128);
const RetryBody = bodyOf({
    respond: Respond,
    versionMode: z.enum(['compare', 'original', 'current']).optional(),
    review: z.object({ original: previewId, current: previewId, planToken: z.string().length(64) }).strict().optional(),
    confirmSideEffects: z.boolean().optional(),
}, 'Retrying a run');

/**
 * @typedef {NonNullable<Awaited<ReturnType<typeof store.getAutomation>>> & {liveDefinition?: unknown}} AutomationRow
 * @typedef {NonNullable<Awaited<ReturnType<typeof store.getRun>>>} RunRow
 * @typedef {import('express').Request} Request
 * @typedef {{a: AutomationRow, original: RunRow, userId: string, access: {role: string}}} RetryContext
 * @param {RetryContext} ctx
 */
async function assertEligible({ a, original, access, userId }) {
    if (!roleSatisfies(access.role, 'edit')) throw new HttpError(403, 'automation_forbidden', 'You need edit access to compare versions.');
    await assertStartAccess(a, access, true, userId);
    if (await isManagedAutomation(a)) {
        throw new HttpError(409, 'retry_managed', 'Use the deployed version in a managed stage.');
    }
    const last = await store.getLatestRunInChain(original.id);
    if ((last || original).status !== 'error' || replayFacts(original).isTest || original.userId !== a.userId ||
        (original.rootRunId && original.rootRunId !== original.id) || !original.version || !a.liveVersion) {
        throw new HttpError(409, 'retry_not_eligible', 'Choose the start of a failed production run with a published version.');
    }
    if (a.liveVersion === original.version) {
        throw new HttpError(409, 'retry_same_version', 'This run already used the current live version.');
    }
    const legs = await store.getRunsInChain(original.id);
    if (!legs.some(leg => leg?.id === original.id) || legs.some(leg => !leg || leg.automationId !== a.id || leg.userId !== a.userId ||
        leg.connectionsMode === 'caller' || replayFacts(leg).isTest)) {
        throw new HttpError(409, 'retry_private', 'This journey cannot be replayed as a production version.');
    }
}

/**
 * The old steps must never reinstate old connection sharing, notification
 * recipients or a more permissive concurrency policy.
 * @param {RetryContext} ctx
 */
async function selectVersions(ctx) {
    const { a, original } = ctx;
    await assertEligible(ctx);
    const previous = await store.getVersionDefinition(a.id, original.version);
    const active = definitionForRun(a, { mode: 'live' });
    if (!previous || active.source !== 'live') {
        throw new HttpError(409, 'retry_snapshot_missing', 'The original or live definition is no longer available.');
    }
    const root = matchingTrigger(previous, active.definition, original.rootStepId, original.triggerKind);
    if (!root) throw new HttpError(409, 'preview_trigger_changed', 'The original trigger is unavailable in the live version.');
    const { liveDefinition: _live, ...row } = a;
    return {
        root,
        original: { ...row, id: a.id, definition: withWorkingSettings(previous, a.definition), version: original.version, runsLiveVersion: true },
        current: { ...row, id: a.id, definition: active.definition, version: a.liveVersion, runsLiveVersion: true },
    };
}

/** @typedef {Awaited<ReturnType<typeof selectVersions>>} Versions
 * @typedef {{original: string, current: string}} Previews
 * @param {RetryContext} ctx @param {Versions} versions @param {Previews} ids */
function tokenFor({ a, original, userId }, versions, ids) {
    return canonicalHash({
        id: a.id, owner: a.userId, org: a.organizationId, viewer: userId, run: original.id,
        payload: original.triggerPayload, trigger: versions.root,
        snapshots: [versions.original, versions.current].map(v => [v.version, v.definition]),
        previews: [ids.original, ids.current],
    });
}

/**
 * Read previous answers and cache hits with the same access and privacy
 * gates as the editor's saved-input dry run. Launch neither preview until
 * both inputs are ready.
 * @param {Request} req @param {import('express').Response} res
 * @param {RetryContext} ctx @param {Versions} versions
 */
async function compareVersions(req, res, ctx, versions) {
    const { original, current } = versions;
    const before = await answersFromRun(req, res, original, ctx.original.id, { withValues: true });
    if (!before) return;
    const after = await answersFromRun(req, res, current, ctx.original.id, { withValues: true });
    if (!after) return;
    const [left, right] = await Promise.all([
        startPreview(ctx, original, before), startPreview(ctx, current, after),
    ]);
    const ids = { original: left, current: right };
    return res.json({
        review: { ...ids, planToken: tokenFor(ctx, versions, ids) },
        original: { version: original.version, actions: wholeRunEffects(original.definition) },
        current: { version: current.version, actions: wholeRunEffects(current.definition) },
    });
}

/** @param {RetryContext} ctx @param {Versions['original']|Versions['current']} row
 * @param {import('./dryRunAnswers.mts').RunAnswersHarness} saved */
async function startPreview(ctx, row, saved) {
    const runner = require('../../core/automationRunner');
    const result = await startCapped(onRunCreated => runner.executeAutomation(row, {
        triggerKind: 'dry_run', mode: 'dry_run', triggerPayload: saved.triggerPayload, isTest: true,
        harness: saved.harness, rootStepId: saved.triggerStepId, startedByUserId: ctx.userId,
        parentRunId: ctx.original.id, onRunCreated,
    }), { respond: 'created', label: 'automation/retry-compare' });
    return String(result.kind === 'pending' ? result.runId : result.run.id);
}

/** @param {RetryContext} ctx @param {Versions} versions @param {Previews} ids */
async function checkPreviews(ctx, versions, ids) {
    for (const key of /** @type {const} */ (['original', 'current'])) {
        const run = await store.getRun(ids[key]);
        if (!run || run.automationId !== ctx.a.id || run.startedByUserId !== ctx.userId || run.userId !== ctx.a.userId ||
            run.parentRunId !== ctx.original.id || run.mode !== 'dry_run' || run.version !== versions[key].version ||
            run.rootStepId !== versions.root || !['success', 'error'].includes(run.status)) {
            throw new HttpError(409, 'retry_preview_required', 'Finish comparing both versions before running live.');
        }
    }
}

/** @param {Request} req @param {RetryContext} ctx @param {Versions} versions */
async function confirmedCopy(req, ctx, versions) {
    const { review, confirmSideEffects, versionMode } = req.body;
    if (confirmSideEffects !== true || !review || !matchesPlan(review.planToken, tokenFor(ctx, versions, review))) {
        throw new HttpError(409, 'retry_review_changed', 'Compare the versions again and confirm the actions before running live.');
    }
    await checkPreviews(ctx, versions, review);
    const selected = versionMode === 'original' ? versions.original : versions.current;
    const { checkBeforeLive } = require('./activate');
    const { kbFindingsFor } = require('./crudContext');
    const { agentsFor } = require('../../automation/liveSideEffects');
    const aiActState = require('../../automation/aiActAuto').defaultAiActAuto().gateState;
    const check = await checkBeforeLive(req, ctx.a, selected.definition, { kbFindingsFor, agentsFor, aiActState });
    if (!check.ok) throw new HttpError(409, 'retry_unavailable', 'This version no longer passes the checks for live execution.');
    return selected;
}

/**
 * Validate ordinary retries too. Passing an obsolete trigger id directly to
 * runDag would either run no steps or enter a regular node reusing the id.
 * The old primary may have moved to triggers[] since a legacy run without
 * rootStepId. Resolve it on the original snapshot before looking it up today.
 * @param {RetryContext} ctx
 */
async function retryEntry({ a, original }) {
    const replay = replayFacts(original);
    const active = definitionForRun(a, {
        mode: replay.simulated ? 'dry_run' : 'live', triggerKind: original.triggerKind,
        isTest: replay.isTest, managed: await isManagedAutomation(a),
    });
    const previous = original.version != null && original.version !== active.version
        ? await store.getVersionDefinition(a.id, original.version)
        : active.definition;
    const rootStepId = matchingTrigger(previous, active.definition, original.rootStepId, original.triggerKind);
    if (!rootStepId) {
        throw new HttpError(409, 'retry_trigger_changed', 'The original trigger is unavailable. Check the current version and start a new run.');
    }
    return { automation: a, rootStepId };
}

/** @param {Request} req @param {import('express').Response} res @param {RetryContext} ctx */
async function retrySelection(req, res, ctx) {
    if (!req.body?.versionMode) {
        if (req.body?.review || req.body?.confirmSideEffects != null) {
            throw new HttpError(400, 'retry_version_required', 'Choose the original or current version.');
        }
        return retryEntry(ctx);
    }
    const versions = await selectVersions(ctx);
    if (req.body.versionMode === 'compare') {
        await compareVersions(req, res, ctx, versions);
        return null;
    }
    return { automation: await confirmedCopy(req, ctx, versions), rootStepId: versions.root };
}

module.exports = { RetryBody, retrySelection };
