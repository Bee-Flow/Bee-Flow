#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: the secrets of the `ai` config record move to sealed rows of their own (2026-12).
 *
 * Provider API keys (and the Vertex service-account key, the Lakera and Mistral OCR keys) were kept in
 * the clear inside the `ai` config record. From this version the record holds a reference per secret
 * and each value is a sealed config row (stores/aiConfigSecrets.mts; configStore resolves the
 * references when the record is read). This rewrites a stored record that still holds a secret
 * inline: the values go to their sealed rows and the inline copies leave the record, in one
 * transaction. A record without inline secrets is left alone, so a rerun changes nothing.
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/ai-provider-keys-sealed-2026-12.js
 */

/**
 * @param {{ configStore?: Pick<typeof import('../stores/configStore'), 'sealInlineAiSecrets'> }} [deps]
 * @returns {Promise<{ sealed: boolean }>}
 */
async function up({ configStore = require('../stores/configStore') } = {}) {
    return configStore.sealInlineAiSecrets();
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[ai-provider-keys-sealed-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
