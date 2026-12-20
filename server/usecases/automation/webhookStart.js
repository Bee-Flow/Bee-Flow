// @typecheck strict
'use strict';

const { definitionForRun } = require('../../core/automationRunner/definitionForRun');
const { responseTargets } = require('../../core/automationModel/webhookResponse.mts');
const { startCapped } = require('../../core/automationRunner/startCapped.mts');

/** @typedef {import('../../core/automationModel/webhookResponse.mts').Reply} Reply */

/**
 * One delivery owns one short response window. The runner receives a
 * function only, with no reference to the request or response objects.
 * Start the clock when the run INSERT commits, including any queue time.
 * @param {Set<string>} targets
 * @param {number} [maxMs]
 */
function responseWindow(targets, maxMs = 2000) {
    /** @type {((reply: Reply | null) => void) | null} */
    let settle = null;
    /** @type {Promise<Reply | null>} */
    const response = new Promise(resolve => { settle = resolve; });
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    let deadline = 0;
    /** @param {Reply | null} reply */
    const finish = reply => {
        if (!settle) return false;
        if (timer) clearTimeout(timer);
        settle(reply);
        settle = null;
        return true;
    };
    const close = () => finish(null);
    const open = () => {
        if (timer || !settle) return;
        deadline = performance.now() + maxMs;
        timer = setTimeout(close, maxMs);
    };
    /** @type {import('../../core/automationRunner/webhookResponse.mts').ReplyToSender} */
    const send = (id, reply) => {
        if (!timer || !targets.has(id) || performance.now() >= deadline) return false;
        return finish(reply);
    };
    return { open, send, close, response };
}

/** @type {import('./webhookReceive.mts').ReceiveDeps['execute']} */
async function startWebhookRun(automation, options) {
    const { webhookAdmission: admission } = options;
    const graph = definitionForRun(automation, { mode: 'live' }).definition;
    const targets = admission.testAddress ? null : responseTargets(graph, admission.triggerStepId || graph?.trigger?.id);
    const window = targets?.size ? responseWindow(targets) : null;
    const result = await startCapped(async created => {
        try {
            return await require('../../core/automationRunner').executeAutomation(automation, {
                ...options, onRunCreated: run => { window?.open(); created(run); },
                ...(window ? { onWebhookResponse: window.send } : {}),
            });
        } finally {
            window?.close();
        }
    }, { respond: 'created', label: 'automation/webhook' });
    const runId = result.kind === 'pending' ? result.runId
        : 'id' in result.run && typeof result.run.id === 'string' ? result.run.id : '';
    const reply = window && runId && await window.response;
    return reply ? { runId, reply } : runId;
}

module.exports = { responseWindow, startWebhookRun };
