// @typecheck strict
const { inputPolicy, shieldForDetection } = require('./inputPolicy.mts');
const { ALL_PII_CATEGORY_IDS, LEGACY_CATEGORY_ALIASES } = require('./categories');
const { selectedPiiCategories } = require('../customTypes/plan');

/** @typedef {import('./inputPolicy.mts').GateConfig & {piiDetectionCategories?: string[] | null}} DetectionConfig */
/** @typedef {import('./inputPolicy.mts').ShieldConfig & {dlpEnabled?: boolean, dlpMode?: string, piiDetectionCategories?: string[]}} ShieldPolicy */

/**
 * Match the input gate's scope. An old, empty list means all categories.
 * An explicitly saved empty selection means none.
 * @param {DetectionConfig | null | undefined} ai
 * @param {ShieldPolicy | null | undefined} shield
 */
function inputCategories(ai, shield) {
    shield = shieldForDetection(shield);
    if (shield) return selectedPiiCategories(shield) ?? ALL_PII_CATEGORY_IDS;
    if (!Array.isArray(ai?.piiDetectionCategories) || !ai.piiDetectionCategories.length) return ALL_PII_CATEGORY_IDS;
    const aliases = /** @type {Record<string, string>} */ (LEGACY_CATEGORY_ALIASES);
    return ai.piiDetectionCategories
        .map((/** @type {string} */ id) => aliases[id] || id)
        .filter((/** @type {string} */ id) => ALL_PII_CATEGORY_IDS.includes(id));
}

/**
 * Baseline protection a status indicator or a workspace check may claim.
 * Individual agents may add further checks. Interactive DLP owns the scan
 * when enabled, including when the regular input gate would allow the text.
 * @param {DetectionConfig | null | undefined} ai
 * @param {ShieldPolicy | null | undefined} shield
 */
function hasInputProtection(ai, shield) {
    const active = shield?.enabled ? shieldForDetection(shield) : null;
    const policy = inputPolicy(ai || {}, false, active, null);
    const protects = active?.dlpEnabled ? active.dlpMode !== 'auto_allow' : policy.action !== 'allow';
    return !!(policy.enabled && protects && inputCategories(ai, active).length);
}

/**
 * Read only input policy settings, without resolving a provider or its
 * secrets. A configuration read error must reach the gate's failure path.
 * @param {Pick<typeof import('../../../stores/configStore'), 'getConfig'>} store
 * @returns {Promise<DetectionConfig & {piiDetectionConfidenceThreshold?: number, piiDetectionCategories?: string[]}>}
 */
async function readInputSettings(store) {
    const ai = await store.getConfig('ai');
    return {
        piiDetectionEnabled: !!ai?.piiDetectionEnabled,
        piiDetectionCategories: ai?.piiDetectionCategories ?? undefined,
        piiDetectionConfidenceThreshold: ai?.piiDetectionConfidenceThreshold ?? 0.7,
        piiDetectionAction: ai?.piiDetectionAction || 'block',
        piiFailureMode: ai?.piiFailureMode,
    };
}

module.exports = { inputCategories, hasInputProtection, readInputSettings };
