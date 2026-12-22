// @typecheck strict
const { HttpError, unavailable } = require('../http/errors');
const { fallback } = require('../../utils/bestEffort');
const { z } = require('../../utils/zod');

const draftId = z.uuid();

/**
 * @param {string|null|undefined} orgId
 * @param {Pick<typeof import('../../stores/configStore'), 'getConfig'|'getConfigFresh'>} [store]
 */
async function readRawPolicy(orgId, store = require('../../stores/configStore')) {
    if (!orgId) return null;
    const key = `org_privacy_shield_${orgId}`;
    return typeof store.getConfigFresh === 'function' ? store.getConfigFresh(key) : store.getConfig(key);
}

/** @param {Parameters<typeof readMainPolicy>} args */
async function readActiveOrgPolicy(...args) {
    const policy = await readMainPolicy(...args);
    return policy?.enabled === true ? policy : null;
}

/**
 * Product visibility only. The runtime still resolves the full policy before
 * enforcing it. Do not fetch a detector status, plan or custom terms here.
 * @param {string|null|undefined} orgId
 * @param {'organisation'|'automations'} [surface]
 */
async function hasOrgShield(orgId, surface = 'organisation') {
    if (!orgId) return false;
    try {
        const policy = await readActiveOrgPolicy(orgId);
        return policy !== null && (surface !== 'automations' || policy.applyToAutomations !== false);
    } catch (error) {
        return fallback('shieldAvailability:organisation', error, false);
    }
}

/**
 * The main editor checks the stored policy separately from the auxiliary
 * routes. An unreadable row must never be treated as an empty policy.
 * @param {string|null|undefined} orgId
 * @param {Pick<typeof import('../../stores/configStore'), 'getConfig'|'getConfigFresh'>} [store]
 */
async function readMainPolicy(orgId, store = require('../../stores/configStore')) {
    if (!orgId) return null;
    const policy = await readRawPolicy(orgId, store).catch((error) => {
        fallback('shieldAvailability:readMainPolicy', error);
        throw unavailableShieldPolicy();
    });
    if (policy != null && !validPolicy(policy, orgId)) throw unavailableShieldPolicy();
    return policy;
}

const unavailableShieldPolicy = () => unavailable('shield_access_unavailable', 'Unable to verify Privacy Shield settings. Try again.');

/** @param {unknown} error */
function isShieldUnavailable(error) {
    return error instanceof HttpError && error.code === 'shield_access_unavailable';
}

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** @param {unknown} value */
const optionalFlag = (value) => value === undefined || typeof value === 'boolean';

/** @param {unknown} value */
const optionalList = (value) => value === undefined || Array.isArray(value);

/** @param {unknown} value */
const optionalTextList = (value) => value === undefined || (Array.isArray(value) && value.every(item => typeof item === 'string'));

/** @param {unknown} value */
const optionalThreshold = (value) => value === undefined || (typeof value === 'number' && value >= 0.1 && value <= 1);

/** @param {unknown} value @param {string} orgId */
function validPolicy(value, orgId) {
    if (!isObject(value) || typeof value.enabled !== 'boolean') return false;
    const validDraft = value._draft === undefined || isObject(value._draft);
    const validTestsKey = value._draftTestsKey === undefined || validDraftTestsKey(value._draftTestsKey, orgId);
    return validDraft && validTestsKey && validControls(value);
}

/** @param {Record<string, any>} value */
function validControls(value) {
    const flags = ['applyToAutomations', 'monitorIntegrations', 'webSearchGuardEnabled', 'disableSearchOnUpload', 'euModeEnabled', 'dlpEnabled'];
    const lists = ['collectionIds', 'piiDetectionCategories', 'webSearchGuardPiiCategories'];
    if (!flags.every(key => optionalFlag(value[key])) || !lists.every(key => optionalTextList(value[key]))) return false;
    if (value.scope !== undefined && (!isObject(value.scope) || !optionalFlag(value.scope.userInput) || !optionalFlag(value.scope.agentOutput))) return false;
    return optionalThreshold(value.piiDetectionConfidenceThreshold) && optionalList(value.customDataTypes) && optionalList(value.customSensitiveTerms)
        && (value.toolPiiPolicy === undefined || validToolPolicy(value.toolPiiPolicy));
}

/** @param {unknown} value */
function validToolPolicy(value) {
    return isObject(value) && ['external', 'internal'].every(key => {
        const rule = value[key];
        return rule === undefined || (isObject(rule) && optionalTextList(rule.blockCategories));
    });
}

/** @param {unknown} key @param {string} orgId */
function validDraftTestsKey(key, orgId) {
    const prefix = `org_${orgId}_custom_data_tests_draft_`;
    if (typeof key !== 'string' || key.length !== prefix.length + 36 || !key.startsWith(prefix)) return false;
    // Only accept the canonical UUID v4 written by the draft editor.
    const id = key.slice(prefix.length);
    return id[14] === '4' && id === id.toLowerCase() && draftId.safeParse(id).success;
}

module.exports = { hasOrgShield, readActiveOrgPolicy, readMainPolicy, isShieldUnavailable, unavailableShieldPolicy };
