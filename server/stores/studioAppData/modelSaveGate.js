// @typecheck strict
/**
 * The check before publication, for a data model save (stores/studioAppData/dataModel.js).
 *
 * A save of a published app's model can break the live version or widen its access. The check
 * (appStudio/goLive/modelGate.mts) is installed from boot (boot/lateBoundPorts.js): this store
 * imports nothing of appStudio. Without it (a store test) every save goes on.
 *
 * The check answers a refusal (thrown here as a 4xx with its code and details), nothing, or a
 * pass with `after`: what it keeps of the save (the reasons, the audit of the acknowledgements),
 * which the store runs once the save is committed.
 */

const { storeError } = require('../lib/managedParts');

/** @typedef {{ status: number, code: string, message: string, details: Record<string, unknown> }} ModelSaveRefusal */
/** @typedef {{ ok: true, after: () => Promise<void> }} ModelSavePass */

/** @type {null | ((input: Record<string, unknown>) => Promise<ModelSaveRefusal | ModelSavePass | null>)} */
let modelSaveGate = null;

/** @param {typeof modelSaveGate} fn */
function setModelSaveGate(fn) {
    modelSaveGate = fn;
}

/**
 * Refuses the save (a 4xx with the gate's code and details) when the check says so; else answers
 * what runs after the commit (null: nothing).
 * @param {{ appId: string, ownerId: string, currentModel: unknown, model: unknown, additiveOnly: boolean, managed: boolean, goLive: unknown, restore?: Array<{ pointId: string, tableId: string, fieldId?: string }> | null }} input
 * @returns {Promise<(() => Promise<void>) | null>}
 */
async function checkGoLive(input) {
    if (!modelSaveGate) return null;
    const verdict = await modelSaveGate({
        appId: input.appId, ownerId: input.ownerId, currentModel: input.currentModel, nextModel: input.model,
        additiveOnly: input.additiveOnly, managed: input.managed, goLive: input.goLive, restore: input.restore ?? null,
    });
    if (!verdict) return null;
    if ('after' in verdict) return verdict.after;
    throw storeError(verdict.status, verdict.code, verdict.message, verdict.details);
}

/**
 * The same check as a dry run, for a save that is not made yet (a builder's change, which waits for
 * the owner when the check would ask something: usecases/studioApps/modelDeps.mts): its verdict,
 * never thrown, and nothing of a pass is kept.
 * @param {{ appId: string, ownerId: string, currentModel: unknown, model: unknown, goLive: unknown }} input
 * @returns {Promise<ModelSaveRefusal | null>}
 */
async function previewGoLive(input) {
    if (!modelSaveGate) return null;
    const verdict = await modelSaveGate({ appId: input.appId, ownerId: input.ownerId, currentModel: input.currentModel, nextModel: input.model, additiveOnly: false, managed: false, goLive: input.goLive });
    return verdict && !('after' in verdict) ? verdict : null;
}

module.exports = { setModelSaveGate, checkGoLive, previewGoLive };
