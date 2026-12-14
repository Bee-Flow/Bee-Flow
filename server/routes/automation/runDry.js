// @typecheck strict
'use strict';

const automationStore = require('../../stores/automationStore');
const { startCapped, pendingRunBody } = require('../../core/automationRunner/startCapped.mts');
const { entryDefinitionOf, resolveTriggerStepId } = require('../../usecases/automation/runEntry');
const { answersFromRun } = require('./dryRunAnswers.mts');
const { dryRunWarnings } = require('../../automation/testing/dryRunWarnings.mts');

/**
 * @param {{ kind?: string } | null | undefined} trigger
 * @param {{ triggerStepId?: string | null }} webhook
 */
function isWebhookTarget(trigger, webhook) {
    return !!trigger && (!webhook.triggerStepId || trigger.kind === 'webhook');
}

/**
 * Both routes require edit access and check the draft revision first.
 * A webhook sample enters through that address's own trigger. It never
 * uses the public URL, spends a nonce or reads a signing credential.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {NonNullable<Awaited<ReturnType<typeof automationStore.getAutomation>>>} a
 * @param {string} userId
 * @param {{ triggerStepId?: string | null }} [webhook]
 */
async function runDry(req, res, a, userId, webhook) {
    const runner = require('../../core/automationRunner');
    const entered = resolveTriggerStepId(await entryDefinitionOf(a), webhook ? webhook.triggerStepId : req.body.triggerStepId);
    if (webhook && !isWebhookTarget(entered.trigger, webhook)) {
        return res.status(409).json({ error: 'This webhook has no matching trigger in the draft.', code: 'webhook_trigger_missing' });
    }
    if (entered.error) return res.status(400).json({ error: entered.error });
    const fromRun = req.body.answersFromRunId ? await answersFromRun(req, res, a, req.body.answersFromRunId) : null;
    if (req.body.answersFromRunId && !fromRun) return undefined;
    const triggerPayload = req.body.triggerPayload ?? fromRun?.triggerPayload ?? (webhook ? {} : null);
    const pausesRequested = req.body.pauses === 'real';
    const outcome = await startCapped((onRunCreated) => runner.executeAutomation(a, {
        triggerKind: webhook ? 'webhook' : 'dry_run', triggerPayload, mode: 'dry_run',
        ...(webhook ? { triggerHeaders: { content_type: 'application/json' } } : {}),
        rootStepId: entered.rootStepId, startedByUserId: userId, onRunCreated,
        pausesRequested, startRequestId: req.body.startRequestId,
        ...(pausesRequested ? { origin: 'builder' } : {}),
        ...(fromRun ? { harness: fromRun.harness } : {}),
    }), { respond: req.body.respond, label: 'automation/dry-run' });
    if (outcome.kind === 'pending') return res.status(202).json(pendingRunBody(outcome.runId));
    // An imported draft remembers a clean dry run of this version (its activation gate reads it).
    await require('../../automation/importGate.mts').noteDryRun(a, outcome.run, automationStore);
    const steps = await automationStore.getRunSteps(outcome.run.id);
    // The payload the run entered with (a pinned trigger sample included).
    const warnings = dryRunWarnings({ steps, definition: a.definition, trigger: entered.trigger, triggerPayload: outcome.run.triggerPayload ?? triggerPayload });
    return res.json({ run: { ...outcome.run, warnings }, steps });
}

module.exports = { runDry };
