const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const { raceRunDag } = require('./runDeadline');
const { bestEffortCounts } = require('../../utils/bestEffort');

class FormInputRequiredError extends Error {}
class ApprovalRequiredError extends Error {}

async function execute(runDag, { timeout = 1000, controller = new AbortController() } = {}) {
    let cleared;
    const result = await raceRunDag({
        engine: { runDag, clampRunTimeout: () => timeout, FormInputRequiredError, ApprovalRequiredError },
        isCancelRequested: async () => false,
        clearRunCancellation: id => { cleared = id; },
    }, {
        automation: {}, ctx: {}, run: { id: 'local' },
        cancelController: controller, cancelSignal: controller.signal,
    });
    assert.equal(cleared, 'local');
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    // Best-effort logging includes the whole Error, including rendered
    // questions or an approval card. None of these are telemetry failures.
    assert.deepEqual(Object.keys(bestEffortCounts()).filter(k => k.includes('runDeadline')), []);
    return result;
}

for (const [ErrorType, status] of [
    [FormInputRequiredError, 'awaiting_form'], [ApprovalRequiredError, 'awaiting_approval'], [Error, 'error'],
]) {
    test(`the race preserves ${status} for finalization without forwarding its payload to the log`, async () => {
        const problem = Object.assign(new ErrorType('await input'), { page: { label: 'private rendered value' } });
        const controller = new AbortController();
        const result = await execute(async () => { throw problem; }, { controller });
        assert.equal(result.runStatus, status);
        assert.equal(result.runErrorObj, problem);
        assert.equal(controller.signal.aborted, false);
    });
}

test('an elapsed deadline waits for a late rejection and preserves the timeout result', async () => {
    let unwound = false;
    const result = await execute(async (_, ctx) => {
        await new Promise(resolve => ctx.cancelSignal.addEventListener('abort', resolve, { once: true }));
        await new Promise(resolve => setImmediate(resolve));
        unwound = true;
        throw new Error('late unwind');
    }, { timeout: 0 });
    assert.equal(unwound, true);
    assert.equal(result.runStatus, 'error');
    assert.equal(result.runErrorMsg, 'Run hard timeout');
    assert.equal(result.wasCancelled, false);
});

test('cancellation stops the running work without recording another failure', async () => {
    const controller = new AbortController();
    const result = await execute(async () => {
        controller.abort();
        await new Promise(resolve => setImmediate(resolve));
    }, { controller });
    assert.equal(result.runStatus, 'cancelled');
    assert.equal(result.wasCancelled, true);
});
