// @typecheck strict
const { isDeepStrictEqual } = require('node:util');
const { badRequest } = require('../core/http/errors');
const { normalizeCategory } = require('../core/privacy/piiCategories');
const { ALL_PII_CATEGORY_IDS, LEGACY_CATEGORY_ALIASES } = require('../core/privacy/piiDetection/categories');
const { isCustomTypeId } = require('../core/privacy/customTypes/ids');
const customShieldDoc = require('../core/privacy/customTypes/shieldDoc');
const exemptions = require('../core/privacy/toolPiiExemptions.mts');
const { checkedModelHosts, checkCollections } = require('./orgShieldSafeguards');
const { applyWebClamps, mergeEditorInput, shieldChanges, customTests, hasExplicitToolPolicy, joinExemptions } = require('./orgPrivacyShieldDocument');

/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ShieldPolicy} ShieldPolicy */
/** @typedef {typeof import('../stores/configStore') & import('../stores/configStore').ConfigStoreExports} ConfigStore */
/** @typedef {Awaited<ReturnType<typeof import('../core/privacy/shieldEntitlements').shieldEntitlements>>} ShieldAccess */
const knownCategories = new Set(ALL_PII_CATEGORY_IDS);
/** @param {string} id */
const canonicalCategory = (id) => normalizeCategory(/** @type {Record<string, string>} */ (LEGACY_CATEGORY_ALIASES)[id] || id);

/**
 * Store the same canonical IDs that validation and the detectors use.
 * @param {unknown} list
 * @param {number} [max]
 */
function builtInPart(list, max = Infinity) {
    if (!Array.isArray(list)) return [];
    const ids = list.filter(c => typeof c === 'string' && !isCustomTypeId(c)).map(c => canonicalCategory(c) ?? c);
    return [...new Set(ids)].slice(0, max);
}

function emptyPlan() {
    return { patch: {}, termErrors: [], typeErrors: [], clampedFields: [], custom: null, customTestsDoc: null };
}

/** @param {ShieldPolicy} patch @param {ShieldPolicy} row */
function preserveDetectorMode(patch, row) {
    // Older policies used the notebook setting as a fallback for all scans.
    // Preserve that effective choice when only the notebook setting changes.
    if (!patch.dlpFailureMode || patch.piiFailureMode || row.piiFailureMode) return patch;
    return { ...patch, piiFailureMode: row.dlpFailureMode ?? 'fail_closed' };
}

/**
 * @param {{orgId: string, changes: ShieldPolicy, storedRow: ShieldPolicy, effective: ShieldPolicy, activating: boolean,
 * access: ShieldAccess, schema: import('zod').ZodType, fields: Record<string, unknown>, configStore: ConfigStore, userId: string}} args
 */
async function planOrgChanges({ orgId, changes, storedRow, effective, activating, access, configStore, schema, fields, userId }) {
    if (!activating && !Object.keys(changes).length) return emptyPlan();
    changes = preserveDetectorMode(changes, storedRow);
    const body = mergeEditorInput(storedRow, changes);
    await checkNewSafeguards(body, changes, storedRow, activating, configStore);
    const customBody = planCustomBody(body, { schema, fields, access, changes, storedRow, effective, activating, orgId });
    const customFeature = access.capabilities.custom_data_types;
    const custom = await customShieldDoc.planPut({
        orgId, body: customBody, storedRow: activating ? effective : storedRow, featureEnabled: customFeature,
        userId, configStore,
    });
    const { typeErrors, clampedFields, customTestsDoc } = planTestSets(body.customDataTests, custom, customFeature, configStore);
    const termErrors = custom.termErrors;

    const toolPiiPolicy = toolPolicyForEdit(body, storedRow, custom, access.capabilities);
    preservePaidExemptions(toolPiiPolicy, activating ? effective : storedRow, custom, customFeature);
    const config = { ...normalizeControls(body), ...normalizeDetection(body, custom), ...normalizeDlp(body), toolPiiPolicy };

    if (activating && (termErrors.length || typeErrors.length || custom.customDataTypes.some(t => t.status === 'invalid' &&
        (access.capabilities.custom_data_types || t.legacy)))) {
        throw badRequest('invalid_request', 'Review your own data types before activating Privacy Shield.', { termErrors, typeErrors });
    }

    const patch = createPolicyPatch(config, changes, storedRow, activating);
    if (!toolPiiPolicy) delete patch.toolPiiPolicy;
    clampPolicyPatch(patch, { body, changes, effective, activating, access, clampedFields, removedTypes: custom.removedIds.length > 0 });
    return { patch, termErrors, typeErrors, clampedFields, custom, customTestsDoc };
}

/** @param {ShieldPolicy} body @param {Omit<Parameters<typeof planOrgChanges>[0], 'userId'|'configStore'>} options */
function planCustomBody(body, { schema, fields, access, changes, storedRow, effective, activating, orgId }) {
    const customBody = activating ? validateActivation(body, { schema, fields, access, orgId }) : { ...changes };
    fillCustomSelections(customBody, { body, changes, storedRow, orgId, access });
    if (activating && !access.capabilities.custom_data_types) {
        const remaining = visibleLegacyRemovals(orgId, effective, storedRow, changes.customDataTypes);
        if (remaining !== null) customBody.customDataTypes = remaining;
    }
    validateCategoryIds(activating ? customBody : changes);
    return customBody;
}

/** @param {ShieldPolicy} body @param {ShieldPolicy} storedRow @param {CustomPlan} custom @param {ShieldAccess['capabilities']} capabilities */
function toolPolicyForEdit(body, storedRow, custom, capabilities) {
    if (!body.toolPiiPolicy || !hasExplicitToolPolicy(body)) return undefined;
    const { toolPiiPolicy } = body;
    const sent = capabilities.web_search_guard ? toolPiiPolicy : { internal: toolPiiPolicy.internal };
    const policy = exemptions.toolPolicyForSave(sent, custom, storedRow.toolPiiPolicy, builtInPart);
    // Keep an implicit legacy external rule until the first explicit tool
    // policy is published. An internal edit alone cannot erase it.
    if (!toolPiiPolicy.external) return { internal: policy.internal };
    return policy;
}

/**
 * A plan that cannot show paid category ids cannot add or remove their app
 * exceptions by submitting a visible-only class.
 * @param {Partial<ReturnType<typeof exemptions.toolPolicyForSave>> | undefined} policy
 * @param {ShieldPolicy} previous @param {CustomPlan} custom @param {boolean} canEditCustom
 */
function preservePaidExemptions(policy, previous, custom, canEditCustom) {
    if (!policy || canEditCustom) return;
    const locked = new Set(custom.customDataTypes.filter(type => !type.legacy).map(type => type.id));
    if (!locked.size) return;
    for (const cls of /** @type {const} */ (['internal', 'external'])) {
        const rule = policy[cls];
        if (!rule) continue;
        const next = joinExemptions(rule.appExemptions, previous.toolPiiPolicy?.[cls]?.appExemptions, locked);
        const normalized = exemptions.normaliseAppExemptions(next, rule.blockCategories);
        if (normalized) rule.appExemptions = normalized;
        else delete rule.appExemptions;
    }
}

/** @param {ShieldPolicy} body @param {ShieldPolicy} changes @param {ShieldPolicy} previous @param {boolean} activating @param {ConfigStore} store */
async function checkNewSafeguards(body, changes, previous, activating, store) {
    if (activating || (changes.collectionIds && !isDeepStrictEqual(previous.collectionIds, changes.collectionIds))) {
        await checkCollections(body.collectionIds, store);
    }
    if (activating || (changes.dlpAllowlistedHosts && !isDeepStrictEqual(previous.dlpAllowlistedHosts, changes.dlpAllowlistedHosts))) {
        body.dlpAllowlistedHosts = checkedModelHosts(body.dlpAllowlistedHosts ?? []);
    }
}

/** @param {ShieldPolicy} body @param {{schema: import('zod').ZodType, fields: Record<string, unknown>, access: ShieldAccess, orgId: string}} options */
function validateActivation(body, { schema, fields, access, orgId }) {
    const activeFields = shieldChanges(body, fields);
    if (!access.capabilities.web_search_guard) {
        delete activeFields.webSearchGuardEnabled;
        delete activeFields.webSearchGuardPiiCategories;
        if (activeFields.toolPiiPolicy) activeFields.toolPiiPolicy = { internal: activeFields.toolPiiPolicy.internal };
    }
    if (!access.capabilities.custom_data_types) {
        hideInapplicableExemptions(activeFields, body, orgId);
        delete activeFields.customDataTypes;
        delete activeFields.customSensitiveTerms;
    }
    const validation = schema.safeParse({ ...activeFields, enabled: true });
    if (!validation.success) {
        throw badRequest('invalid_request', 'Review the saved Privacy Shield settings before activating.', validation.error.issues.map(issue => ({
            path: issue.path.join('.'), message: issue.message,
        })));
    }
    return activeFields;
}

/** @param {ShieldPolicy} fields @param {ShieldPolicy} policy @param {string} orgId */
function hideInapplicableExemptions(fields, policy, orgId) {
    if (!fields.toolPiiPolicy) return;
    const visible = {
        toolPiiPolicy: structuredClone(Object.fromEntries(Object.entries(fields.toolPiiPolicy).filter(([, rule]) => rule))),
    };
    customShieldDoc.applyToGetResponse(visible, { orgId, stored: policy, featureEnabled: false });
    for (const rule of /** @type {Array<{appExemptions?: Record<string, string[]>}>} */ (Object.values(visible.toolPiiPolicy))) {
        if (rule?.appExemptions) {
            rule.appExemptions = Object.fromEntries(Object.entries(rule.appExemptions).filter(([, ids]) => ids.length > 0));
        }
    }
    fields.toolPiiPolicy = visible.toolPiiPolicy;
}

/** @param {ShieldPolicy} selected @param {{body:ShieldPolicy, changes:ShieldPolicy, storedRow:ShieldPolicy, orgId:string, access:ShieldAccess}} options */
function fillCustomSelections(selected, { body, changes, storedRow, orgId, access }) {
    const listKeys = ['piiDetectionCategories', 'webSearchGuardPiiCategories', 'toolPiiPolicy'];
    if (selected.customDataTypes === undefined && !(access.capabilities.custom_data_types && listKeys.some(key => Object.hasOwn(changes, key)))) return;
    if (selected.customDataTypes === undefined && changes.customSensitiveTerms === undefined) {
        selected.customDataTypes = customShieldDoc.typesForPolicy(storedRow, orgId);
    }
    for (const key of listKeys) selected[key] = body[key];
}

/** @param {string} orgId @param {ShieldPolicy} effective @param {ShieldPolicy} storedRow @param {unknown[] | undefined} incoming */
function visibleLegacyRemovals(orgId, effective, storedRow, incoming) {
    const before = customShieldDoc.typesForPolicy(effective, orgId).filter(type => type.legacy);
    const after = new Set(customShieldDoc.typesForPolicy(storedRow, orgId).map(type => type.id));
    if (incoming !== undefined) return incoming;
    const remaining = before.filter(type => after.has(type.id));
    return remaining.length < before.length ? remaining : null;
}

/** @param {ShieldPolicy} fields */
function validateCategoryIds(fields) {
    const lists = {
        piiDetectionCategories: fields.piiDetectionCategories,
        webSearchGuardPiiCategories: fields.webSearchGuardPiiCategories,
        'toolPiiPolicy.external.blockCategories': fields.toolPiiPolicy?.external?.blockCategories,
        'toolPiiPolicy.internal.blockCategories': fields.toolPiiPolicy?.internal?.blockCategories,
    };
    for (const [field, ids] of Object.entries(lists)) {
        if (Array.isArray(ids) && ids.some(id => !isCustomTypeId(id) && !knownCategories.has(canonicalCategory(id) ?? ''))) {
            throw badRequest('invalid_request', 'Select a known personal data category.', [{ path: `body.${field}`, message: 'Select a known personal data category.' }]);
        }
    }
}

/** @typedef {Awaited<ReturnType<typeof customShieldDoc.planPut>>} CustomPlan */

/** @param {unknown} input @param {CustomPlan} custom @param {boolean} customFeature @param {ConfigStore} configStore */
function planTestSets(input, custom, customFeature, configStore) {
    const typeErrors = [...custom.typeErrors];
    const customClamped = [...custom.clamped];

    // Test sets are checked before anything is written (a set over its size
    // limit refuses the whole save) and stored after the shield is.
    let customTestsDoc = null;
    if (input !== undefined) {
        if (customFeature) {
            const { doc, errors } = customTests(configStore).sanitizeTests(input, {
                typeIds: custom.customDataTypes.map(t => t.id),
                methods: Object.fromEntries(custom.customDataTypes.map(t => [t.id, t.method])),
            });
            customTestsDoc = doc;
            typeErrors.push(...errors);
        } else {
            customClamped.push('customDataTests');
        }
    }
    return { typeErrors, clampedFields: customClamped, customTestsDoc };
}

/** @param {ShieldPolicy} body */
function normalizeControls(body) {
    return {
        collectionIds: body.collectionIds ?? [],
        scope: { userInput: body.scope?.userInput !== false, agentOutput: body.scope?.agentOutput !== false },
        action: body.action ?? 'delete',
        euModeEnabled: !!body.euModeEnabled,
        disableSearchOnUpload: !!body.disableSearchOnUpload,
        monitorIntegrations: !!body.monitorIntegrations,
        applyToAutomations: body.applyToAutomations !== false,
        privacy_scan_knowledge_bases: body.privacy_scan_knowledge_bases !== false,
        showRawPayload: !!body.showRawPayload,
    };
}

/** @param {ShieldPolicy} body @param {CustomPlan} custom */
function normalizeDetection(body, custom) {
    return {
        webSearchGuardEnabled: !!body.webSearchGuardEnabled,
        explicitPiiCategories: Array.isArray(body.piiDetectionCategories),
        piiDetectionCategories: [...builtInPart(body.piiDetectionCategories), ...custom.lists.pii],
        piiDetectionConfidenceThreshold: body.piiDetectionConfidenceThreshold ?? 0.7,
        piiDetectionAction: body.piiDetectionAction ?? 'block',
        piiFailureMode: body.piiFailureMode ?? body.dlpFailureMode ?? 'fail_closed',
        attachmentLargeInputPolicy: body.attachmentLargeInputPolicy ?? 'fail_open',
        webSearchGuardPiiCategories: [...builtInPart(body.webSearchGuardPiiCategories), ...custom.lists.webSearch],
        customSensitiveTerms: custom.mirror,
        customDataTypes: custom.customDataTypes,
        piiAllowTerms: normalizeAllowTerms(body.piiAllowTerms),
        piiAllowPublicOrgs: body.piiAllowPublicOrgs !== false,
    };
}

/** @param {unknown} list */
function normalizeAllowTerms(list) {
    if (!Array.isArray(list)) return [];
    return list.map(value => typeof value === 'string' ? value : value?.term)
        .filter(value => typeof value === 'string' && value.trim())
        .map(value => value.trim().slice(0, 120)).slice(0, 500);
}

/** @param {ShieldPolicy} body */
function normalizeDlp(body) {
    return {
        dlpEnabled: !!body.dlpEnabled,
        dlpScope: body.dlpScope ?? 'external',
        // Legacy policies derive the action from piiDetectionAction until
        // the administrator explicitly selects a DLP mode.
        ...(body.dlpMode !== undefined && { dlpMode: body.dlpMode }),
        dlpAlwaysReview: !!body.dlpAlwaysReview,
        dlpFailureMode: body.dlpFailureMode ?? 'fail_closed',
        dlpAllowlistedHosts: body.dlpAllowlistedHosts?.slice(0, 50) ?? [],
    };
}

/** @param {ShieldPolicy} config @param {ShieldPolicy} changes @param {ShieldPolicy} storedRow @param {boolean} activating */
function createPolicyPatch(config, changes, storedRow, activating) {
    /** @type {ShieldPolicy} */
    const patch = {};
    for (const [key, value] of Object.entries(config)) {
        if (activating || Object.hasOwn(changes, key)) patch[key] = value;
    }
    if (Object.hasOwn(changes, 'piiDetectionCategories')) patch.explicitPiiCategories = config.explicitPiiCategories;
    if (activating && !Object.hasOwn(changes, 'piiDetectionCategories')) {
        patch.explicitPiiCategories = storedRow.explicitPiiCategories === true;
    }
    const editsTypes = Object.hasOwn(changes, 'customSensitiveTerms') || Object.hasOwn(changes, 'customDataTypes');
    if (editsTypes) includeChangedTypes(patch, config, storedRow);
    else if (!activating && patch.toolPiiPolicy) {
        for (const cls of /** @type {const} */ (['external', 'internal'])) {
            if (!Object.hasOwn(changes.toolPiiPolicy || {}, cls)) delete patch.toolPiiPolicy[cls];
        }
    }
    return patch;
}

/** @param {ShieldPolicy} patch @param {ShieldPolicy} config @param {ShieldPolicy} storedRow */
function includeChangedTypes(patch, config, storedRow) {
    for (const key of ['customDataTypes', 'customSensitiveTerms']) patch[key] = config[key];
    for (const key of ['piiDetectionCategories', 'webSearchGuardPiiCategories', 'toolPiiPolicy']) {
        if (!isDeepStrictEqual(config[key], storedRow[key])) patch[key] = config[key];
    }
}

/** @param {ShieldPolicy} patch @param {{body:ShieldPolicy, changes:ShieldPolicy, effective:ShieldPolicy,
 * activating:boolean, access:ShieldAccess, clampedFields:string[], removedTypes:boolean}} options */
function clampPolicyPatch(patch, { body, changes, effective, activating, access, clampedFields, removedTypes }) {
    if (!access.capabilities.pii_tokenize && patch.piiDetectionAction === 'tokenize' && effective.piiDetectionAction !== 'tokenize') {
        delete patch.piiDetectionAction;
        clampedFields.push('piiDetectionAction');
    }
    if (!access.capabilities.web_search_guard) lockExternalRules(patch, body, Boolean(activating || changes.toolPiiPolicy?.external), clampedFields);
    if (activating && !access.capabilities.custom_data_types && !removedTypes) {
        delete patch.customDataTypes;
        delete patch.customSensitiveTerms;
    }
}

/** @param {ShieldPolicy} patch @param {ShieldPolicy} body @param {boolean} externalChanged @param {string[]} clampedFields */
function lockExternalRules(patch, body, externalChanged, clampedFields) {
    const external = externalChanged ? body.toolPiiPolicy?.external : undefined;
    const restricted = applyWebClamps({ ...patch, toolPiiPolicy: { external } }, false);
    clampedFields.push(...restricted);
    delete patch.webSearchGuardEnabled;
    delete patch.webSearchGuardPiiCategories;
    if (patch.toolPiiPolicy) {
        delete patch.toolPiiPolicy.external;
        if (!Object.keys(patch.toolPiiPolicy).length) delete patch.toolPiiPolicy;
    }
}

module.exports = { planOrgChanges, emptyPlan };
