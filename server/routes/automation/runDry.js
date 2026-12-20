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
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {NonNullable<Awaited<ReturnType<typeof automationStore.getAutomation>>>} a
 */
async function savedInputs(req, res, a) {
    const source = req.body.valuesFromRunId || req.body.answersFromRunId;
    if (!source) return undefined;
    return answersFromRun(req, res, a, source, { withValues: !!req.body.valuesFromRunId });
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
    const fromRun = await savedInputs(req, res, a);
    if (fromRun === null) return undefined;
    const triggerId = webhook ? webhook.triggerStepId : (fromRun?.triggerStepId ?? req.body.triggerStepId);
    const entered = resolveTriggerStepId(await entryDefinitionOf(a), triggerId);
    if (webhook && !isWebhookTarget(entered.trigger, webhook)) {
        return res.status(409).json({ error: 'This webhook has no matching trigger in the draft.', code: 'webhook_trigger_missing' });
    }
    if (entered.error) return res.status(400).json({ error: entered.error });
    // A restart uses the original pair of trigger and input. Old clients
    // may still send the primary trigger's pinned example alongside it.
    const triggerPayload = fromRun ? fromRun.triggerPayload : (req.body.triggerPayload ?? (webhook ? {} : null));
    const pausesRequested = req.body.pauses === 'real';
    // The response can be sent at creation or at the cap. Tie the gate to
    // the runner promise so the saved version still gets credit on completion.
    const usesRecordedValues = !!req.body.valuesFromRunId;
    const outcome = await startCapped((onRunCreated) => runner.executeAutomation(a, {
        triggerKind: webhook ? 'webhook' : 'dry_run', triggerPayload, mode: 'dry_run',
        ...(webhook ? { triggerHeaders: { content_type: 'application/json' } } : {}),
        rootStepId: entered.rootStepId, startedByUserId: userId, onRunCreated,
        pausesRequested, startRequestId: req.body.startRequestId,
        ...(pausesRequested ? { origin: 'builder' } : {}),
        ...(fromRun ? { harness: fromRun.harness } : {}),
    }).then(async (run) => {
        if (!usesRecordedValues) await require('../../automation/importGate.mts').noteDryRun(a, run, automationStore);
        return run;
    }), { respond: req.body.respond, label: 'automation/dry-run' });
    if (outcome.kind === 'pending') return res.status(202).json(pendingRunBody(outcome.runId));
    const steps = await automationStore.getRunSteps(outcome.run.id);
    // The payload the run entered with (a pinned trigger sample included).
    const warnings = dryRunWarnings({ steps, definition: a.definition, trigger: entered.trigger, triggerPayload: outcome.run.triggerPayload ?? triggerPayload });
    return res.json({ run: { ...outcome.run, warnings }, steps });
}

module.exports = { runDry };
