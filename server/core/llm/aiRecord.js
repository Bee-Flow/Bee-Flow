// @typecheck strict
/**
 * The `ai` config record, read for a change.
 *
 * configStore.getConfig hands out the object in its cache, shared by every
 * reader in the process. A caller that changes that object and then fails to
 * write it leaves the process's config ahead of the database until the cache
 * entry expires: a provider that is not in the database is listed, a deleted one is
 * gone, and the next successful write of someone else persists it after all.
 * So a writer works on a private copy and the cache only moves when setConfig
 * succeeded (it drops the entry).
 */

const configStore = require('../../stores/configStore');
const { GREENPT_BASE_URL, GREENPT_DEFAULT_ID } = require('../providers/greenptModels.mts');

/** @returns {Promise<Record<string, any>>} a private, deep copy of the `ai` record ({} when there is none) */
async function loadAiForWrite() {
    return structuredClone((await configStore.getConfig('ai')) || {});
}

// Get full config from configStore
async function getFullConfig() {
    /** @type {Awaited<ReturnType<typeof loadAiForWrite>>} */
    const ai = await configStore.getConfig('ai') || {};
    // Keep the managed key only in the secret store. Never mutate the shared
    // config cache or leave a second, usable key behind after disconnection.
    if (!ai.providers?.some((/** @type {{ id: string }} */ p) => p.id === GREENPT_DEFAULT_ID)) return ai;
    const apiKey = await configStore.getSecret('greenpt_api_key');
    const providers = ai.providers.flatMap((/** @type {{ id: string, type: string }} */ p) => {
        if (p.id !== GREENPT_DEFAULT_ID) return [p];
        return apiKey && p.type === 'greenpt' ? [{ ...p, url: GREENPT_BASE_URL, apiKey }] : [];
    });
    return { ...ai, providers };
}

module.exports = { loadAiForWrite, getFullConfig };
