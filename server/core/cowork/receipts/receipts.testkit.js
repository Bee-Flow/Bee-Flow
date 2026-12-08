// @typecheck strict
/**
 * Shared set-up of the receipt tests: a secret store in memory, as the config store would hold the receipt keys.
 *
 *   const keyStore = memorySecrets();
 *   const ring = await receiptKeyring(keyStore);
 */

'use strict';

/** @returns {import('./receiptKey.mts').SecretStore} */
function memorySecrets() {
    /** @type {Map<string, string>} */
    const kept = new Map();
    return {
        getSecret: async (k) => kept.get(k) ?? null,
        setSecretIfAbsent: async (k, v) => { if (!kept.has(k)) kept.set(k, v); return kept.get(k) ?? null; },
    };
}

module.exports = { memorySecrets };
