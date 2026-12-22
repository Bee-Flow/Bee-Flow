// @typecheck strict
/**
 * Build an org Privacy-Shield config object from a signup-wizard payload.
 *
 * Writes the REAL fields the runtime PII pipeline consumes
 * (piiDetectionCategories / piiDetectionAction / piiDetectionConfidenceThreshold
 * / enabled) — not the dead `moderation*` fields the old signup code wrote,
 * which the runtime no longer reads. This makes a wizard-created org's shield
 * identical to what Settings → Privacy Shield (orgPrivacyShield.js PUT) produces.
 *
 * Accepts the new `orgDetails.privacyShield` shape:
 *   { enabled, piiDetectionCategories, piiDetectionAction, euModeEnabled }
 * and falls back to the legacy coarse `orgDetails.privacyLevel`
 * ('off' | 'basic' | 'strict') so any older / non-wizard caller still produces
 * a valid config. Returns null when the shield should be OFF (write nothing).
 *
 * The organisation signup path verifies paid options before the first write.
 * Read-time protection deliberately preserves previously saved actions.
 */
const { ALL_PII_CATEGORY_IDS } = require('./piiDetection/categories');

const VALID_PII_ACTIONS = ['block', 'tokenize', 'warn'];

/**
 * @param {{ privacyShield?: { enabled?: boolean, piiDetectionCategories?: string[], piiDetectionAction?: string,
 *   euModeEnabled?: boolean }, privacyLevel?: string, euModeEnabled?: boolean }} [orgDetails]
 * @param {{ updatedBy?: string }} [opts]
 */
function buildSignupShieldConfig(orgDetails = {}, { updatedBy = 'system-signup' } = {}) {
    const valid = new Set(ALL_PII_CATEGORY_IDS);
    const ps = orgDetails.privacyShield;

    /** @type {boolean} */
    let enabled;
    /** @type {string[]} */
    let categories;
    /** @type {string} */
    let action;
    /** @type {boolean} */
    let euMode;

    if (ps && typeof ps === 'object') {
        enabled = ps.enabled !== false;
        categories = Array.isArray(ps.piiDetectionCategories) ? ps.piiDetectionCategories : [];
        action = typeof ps.piiDetectionAction === 'string' && VALID_PII_ACTIONS.includes(ps.piiDetectionAction) ? ps.piiDetectionAction : 'block';
        euMode = !!ps.euModeEnabled;
    } else {
        // Legacy coarse level. 'basic' leaves categories empty → runtime falls
        // back to all categories; 'strict' selects all explicitly.
        const level = orgDetails.privacyLevel || 'off';
        if (level === 'off') return null;
        enabled = true;
        categories = level === 'strict' ? [...ALL_PII_CATEGORY_IDS] : [];
        action = 'block';
        euMode = !!orgDetails.euModeEnabled;
    }

    if (!enabled) return null;

    return {
        enabled: true,
        collectionIds: /** @type {string[]} */ ([]),
        scope: { userInput: true, agentOutput: true },
        action: 'delete',
        euModeEnabled: euMode,
        piiDetectionCategories: categories.filter(id => valid.has(id)),
        piiDetectionConfidenceThreshold: 0.7,
        piiDetectionAction: action,
        updatedAt: new Date().toISOString(),
        updatedBy,
    };
}

/**
 * A trial may be granted later. Only a verified, current licence can select
 * tokenisation now. Keep the requested protection on if billing is unavailable.
 * @param {string | null} orgId
 * @param {Parameters<typeof buildSignupShieldConfig>[0]} details
 */
async function buildLicensedSignupShield(orgId, details) {
    const shield = buildSignupShieldConfig(details);
    if (shield?.piiDetectionAction !== 'tokenize') return shield;
    try {
        if (orgId && (await require('./shieldEntitlements').shieldEntitlements(orgId)).capabilities.pii_tokenize) return shield;
    } catch (error) {
        require('../../utils/bestEffort').fallback('signupShield:licence', error);
    }
    return { ...shield, piiDetectionAction: 'block' };
}

module.exports = { buildSignupShieldConfig, buildLicensedSignupShield, VALID_PII_ACTIONS };
