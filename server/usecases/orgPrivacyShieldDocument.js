// @typecheck strict
const { createHash, randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { conflict, unavailable } = require('../core/http/errors');
const customShieldDoc = require('../core/privacy/customTypes/shieldDoc');
const exemptions = require('../core/privacy/toolPiiExemptions.mts');

/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ShieldPolicy} ShieldPolicy */
/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ShieldDocument} ShieldDocument */
/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ToolRule} ToolRule */
/** @typedef {typeof import('../stores/configStore') & import('../stores/configStore').ConfigStoreExports} ConfigStore */
/** @typedef {Awaited<ReturnType<typeof import('../core/privacy/shieldEntitlements').shieldEntitlements>>} ShieldAccess */

/** @param {ConfigStore} configStore */
function customTests(configStore) {
    const { sanitizeTests, createTestsStore } = require('../core/privacy/customData/testsStore');
    return { sanitizeTests, ...createTestsStore({ configStore }) };
}

/**
 * In-place clamp of a stored config blob to the tier's allowed values.
 * Returns the list of fields that had to be clamped so the caller can
 * surface a `clamped_fields` marker in the response.
 * @param {{ webSearchGuardEnabled?: boolean, webSearchGuardPiiCategories?: string[], toolPiiPolicy?: { external?: { blockCategories?: string[], appExemptions?: Record<string, string[]> }, internal?: { blockCategories?: string[] } } }} config
 * @param {boolean} hasWebSearchGuard
 */
function applyWebClamps(config, hasWebSearchGuard) {
    const clamped = [];
    // NOTE: `piiDetectionAction` is intentionally NOT clamped to 'block' anymore.
    // An explicitly-saved "tokenize" is honored end-to-end (see
    // orgShield.applyTierClampsToShield). The SPA already gates SELECTING tokenize
    // via `canTokenizePii`, so the page shows + persists the admin's real choice.
    if (!hasWebSearchGuard) {
        if (config.webSearchGuardEnabled) {
            config.webSearchGuardEnabled = false;
            clamped.push('webSearchGuardEnabled');
        }
        if (Array.isArray(config.webSearchGuardPiiCategories) && config.webSearchGuardPiiCategories.length > 0) {
            config.webSearchGuardPiiCategories = [];
            clamped.push('webSearchGuardPiiCategories');
        }
        // External-tool PII blocking shares the Web-Search-Guard licence gate
        // (it's the generalization). Internal-tool blocking is left untouched
        // on every tier (the data never leaves the box).
        const hasExternalPolicy = !!config.toolPiiPolicy?.external?.blockCategories?.length || !!config.toolPiiPolicy?.external?.appExemptions;
        if (config.toolPiiPolicy?.external) { // undefined > 0 is false too
            config.toolPiiPolicy = {
                ...config.toolPiiPolicy,
                external: { blockCategories: [] },
            };
            if (hasExternalPolicy) clamped.push('toolPiiPolicy.external');
        }
    }
    return clamped;
}

/**
 * @param {unknown} row
 */
function revisionFor(row) {
    return createHash('sha256').update(JSON.stringify(row ?? null)).digest('hex');
}

/** @param {unknown} row @param {ShieldAccess['capabilities']} capabilities */
function editorRevision(row, capabilities) {
    const flags = [capabilities.pii_tokenize, capabilities.web_search_guard,
        capabilities.custom_data_types, capabilities.advanced_usage_monitoring];
    return createHash('sha256').update(JSON.stringify([revisionFor(row), flags])).digest('hex');
}

/** @param {ShieldDocument | null} row @returns {ShieldPolicy} */
function policyFields(row) {
    const { _draft, _draftTestsKey, _managedRevision, ...policy } = row ?? {};
    return policy;
}

/** @param {ShieldDocument | null} row @returns {ShieldPolicy} */
function editorPolicy(row) {
    const policy = policyFields(row);
    return policy.enabled === true ? policy : { ...mergeChanges(policy, row?._draft || {}), enabled: false };
}

/**
 * @param {ShieldPolicy} body @param {Record<string, unknown>} fields
 * @returns {ShieldPolicy}
 */
function shieldChanges(body, fields) {
    return Object.fromEntries(Object.entries(body).filter(([key, value]) =>
        value !== undefined && Object.hasOwn(fields, key) && !['enabled', 'revision', 'discardDraft'].includes(key)));
}

/** @param {ShieldPolicy} base @param {ShieldPolicy} changes */
function mergeChanges(base, changes) {
    const merged = { ...base, ...changes };
    if (changes.scope) merged.scope = { ...base.scope, ...changes.scope };
    if (changes.toolPiiPolicy) merged.toolPiiPolicy = { ...base.toolPiiPolicy, ...changes.toolPiiPolicy };
    return merged;
}

/**
 * An exception-only edit inherits the current block list, including any
 * legacy web guard. A published rule is a complete replacement so removing
 * its last exception cannot reintroduce the old map.
 * @param {ShieldPolicy} base
 * @param {ShieldPolicy} changes
 */
function mergeEditorInput(base, changes) {
    const body = mergeChanges(base, changes);
    if (!changes.toolPiiPolicy || !body.toolPiiPolicy) return body;
    for (const cls of /** @type {const} */ (['external', 'internal'])) {
        const rule = changes.toolPiiPolicy[cls];
        if (rule && rule.blockCategories === undefined) {
            const inherited = base.toolPiiPolicy?.[cls]?.blockCategories ?? synthesizeToolPiiPolicy(base)[cls].blockCategories;
            body.toolPiiPolicy[cls] = { ...rule, blockCategories: inherited };
        }
    }
    return body;
}

/** @param {Record<string, string[]>|undefined} editable @param {Record<string, string[]>|undefined} saved @param {Set<string>} locked */
function joinExemptions(editable, saved, locked) {
    const apps = new Set([...Object.keys(editable || {}), ...Object.keys(saved || {})]);
    return Object.fromEntries([...apps].map(app => [app, [
        ...(editable?.[app] || []).filter(id => !locked.has(id)),
        ...(saved?.[app] || []).filter(id => locked.has(id)),
    ]]));
}

/** @param {ShieldPolicy} row */
function hasExplicitToolPolicy(row) {
    return Boolean(row?.toolPiiPolicy?.external || row?.toolPiiPolicy?.internal);
}

/**
 * @param {{orgId: string, row: ShieldDocument | null, effective: ShieldPolicy, patch: ShieldPolicy, enabled: boolean,
 * discardDraft?: boolean, managed: boolean, capabilities: ShieldAccess['capabilities'], echoed: Set<string>, userId: string}} args
 */
function composePolicy({ orgId, row, effective, patch, enabled, discardDraft, managed, capabilities, echoed, userId }) {
    /** @type {ShieldDocument} */
    const next = enabled ? { ...mergeChanges(effective, patch), enabled } : { ...effective, enabled };
    if (enabled && patch.scope) next.scope = patch.scope;
    if (enabled) inheritLegacyExternal(next, effective);
    for (const key of echoed) delete next[key];
    const previousDraft = row?._draft || {};
    const draft = planDormantPatch({ orgId, previousDraft, next, patch, effective, enabled, capabilities });
    if (!discardDraft && Object.keys(draft).length) next._draft = draft;
    if (!discardDraft && row?._draftTestsKey) next._draftTestsKey = row._draftTestsKey;
    if (managed) next._managedRevision = randomUUID();
    next.updatedAt = new Date().toISOString();
    next.updatedBy = userId;
    return next;
}

/** @param {ShieldPolicy} next @param {ShieldPolicy} before */
function inheritLegacyExternal(next, before) {
    if (next.webSearchGuardEnabled !== true || hasExplicitToolPolicy(before)) return;
    if (!next.toolPiiPolicy?.internal || next.toolPiiPolicy.external) return;
    const { toolPiiPolicy: _explicit, ...legacy } = next;
    next.toolPiiPolicy.external = synthesizeToolPiiPolicy(legacy).external;
}

/** @param {{orgId:string, previousDraft:ShieldPolicy, next:ShieldDocument, patch:ShieldPolicy, effective:ShieldPolicy,
 * enabled:boolean, capabilities:ShieldAccess['capabilities']}} options */
function planDormantPatch({ orgId, previousDraft, next, patch, effective, enabled, capabilities }) {
    /** @type {ShieldPolicy} */
    const draft = enabled
        ? Object.fromEntries(Object.entries(previousDraft).filter(([key]) => !Object.hasOwn(patch, key)))
        : Object.fromEntries(Object.entries(mergeChanges(previousDraft, patch)).filter(([key, value]) => !isDeepStrictEqual(effective[key], value)));
    if (!enabled && draft.toolPiiPolicy) {
        /** @type {Record<string, ToolRule | undefined>} */
        const activeRules = effective.toolPiiPolicy ?? {};
        draft.toolPiiPolicy = Object.fromEntries(Object.entries(draft.toolPiiPolicy).filter(
            ([cls, value]) => !isDeepStrictEqual(activeRules[cls], value),
        ));
        if (!Object.keys(draft.toolPiiPolicy).length) delete draft.toolPiiPolicy;
    }
    // The locked external class belongs to the dormant draft even if a related
    // internal class is changed or published on a lower tier.
    if (!capabilities.web_search_guard && previousDraft.toolPiiPolicy?.external) {
        draft.toolPiiPolicy = { ...draft.toolPiiPolicy, external: previousDraft.toolPiiPolicy.external };
    }
    if (enabled && !capabilities.custom_data_types) {
        keepDormantCustomTypes(orgId, previousDraft, next, draft);
        keepDormantCustomSelections(orgId, previousDraft, next, draft);
    }
    return draft;
}

/** @param {string} orgId @param {ShieldPolicy} previousDraft @param {ShieldPolicy} next @param {ShieldPolicy} draft */
function keepDormantCustomTypes(orgId, previousDraft, next, draft) {
    if (!Object.hasOwn(previousDraft, 'customDataTypes')) return;
    const current = customShieldDoc.typesForPolicy(next, orgId);
    const pending = customShieldDoc.typesForPolicy(previousDraft, orgId);
    if (!isDeepStrictEqual(pending, current)) {
        draft.customDataTypes = previousDraft.customDataTypes;
        if (Object.hasOwn(previousDraft, 'customSensitiveTerms')) draft.customSensitiveTerms = previousDraft.customSensitiveTerms;
    }
}

/** @param {ShieldPolicy} config */
function synthesizeToolPiiPolicy(config) {
    return require('../core/privacy/orgShield').synthesizeToolPiiPolicy(config);
}

/** @param {string} orgId @param {string} userId @param {ShieldPolicy} before @param {ShieldPolicy} after @param {ShieldAccess['capabilities']} capabilities */
function auditExemptionsForChange(orgId, userId, before, after, capabilities) {
    const effective = (/** @type {ShieldPolicy} */ policy) => {
        if (policy.enabled !== true) return null;
        // Implicit legacy categories never carry app exceptions.
        const copy = { toolPiiPolicy: structuredClone(policy.toolPiiPolicy) };
        applyWebClamps(copy, capabilities.web_search_guard);
        customShieldDoc.applyToGetResponse(copy, { orgId, stored: policy, featureEnabled: capabilities.custom_data_types });
        return copy.toolPiiPolicy;
    };
    return exemptions.exemptionAuditLines(orgId, userId, effective(before), effective(after));
}

/**
 * A plan downgrade can hide switches for non-migrated types in a draft.
 * Keep those explicit choices with the draft when the remaining policy is activated.
 * @param {string} orgId @param {ShieldPolicy} previousDraft @param {ShieldPolicy} next @param {ShieldPolicy} draft
 */
function keepDormantCustomSelections(orgId, previousDraft, next, draft) {
    const types = [...customShieldDoc.typesForPolicy(next, orgId), ...customShieldDoc.typesForPolicy(previousDraft, orgId)];
    const unavailableIds = new Set(types.filter(type => !type.legacy).map(type => type.id));
    const locked = (/** @type {string} */ id) => unavailableIds.has(id);
    const keep = (/** @type {string[] | undefined} */ pending, /** @type {string[] | undefined} */ active) => {
        if (!pending) return undefined;
        const staged = pending.filter(locked);
        if (isDeepStrictEqual(staged, (active || []).filter(locked))) return undefined;
        return [...(active || []).filter(id => !locked(id)), ...staged];
    };
    for (const key of /** @type {const} */ (['piiDetectionCategories', 'webSearchGuardPiiCategories'])) {
        const list = keep(previousDraft[key], next[key]);
        if (list) draft[key] = list;
    }
    for (const cls of /** @type {const} */ (['external', 'internal'])) {
        const pending = previousDraft.toolPiiPolicy?.[cls];
        const active = next.toolPiiPolicy?.[cls];
        const list = keep(pending?.blockCategories, active?.blockCategories);
        keepDormantToolClass(draft, cls, { pending, active, list, unavailableIds });
    }
}

/** @param {ShieldPolicy} draft @param {import('../core/privacy/toolPiiExemptions.mts').ToolClass} cls @param {{pending:ToolRule|undefined, active:ToolRule|undefined, list:string[]|undefined, unavailableIds:Set<string>}} fields */
function keepDormantToolClass(draft, cls, { pending, active, list, unavailableIds }) {
    if (!pending || draft.toolPiiPolicy?.[cls]) return;
    const stored = active?.appExemptions;
    const blocks = list || active?.blockCategories || [];
    const appExemptions = exemptions.normaliseAppExemptions(joinExemptions(stored, pending.appExemptions, unavailableIds), blocks) ?? undefined;
    if (!list && isDeepStrictEqual(appExemptions, stored)) return;
    draft.toolPiiPolicy = { ...draft.toolPiiPolicy, [cls]: { blockCategories: blocks, ...(appExemptions ? { appExemptions } : {}) } };
}

/** @param {string|null} raw @param {boolean} required */
function parseTestDocument(raw, required) {
    if (!raw && !required) return {};
    try {
        const parsed = JSON.parse(raw || '');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (error) {
        // The parsing error can contain test sentence text.
        if (!(error instanceof SyntaxError)) throw error;
    }
    throw unavailable('shield_access_unavailable', 'Unable to read the saved Privacy Shield tests. Try again.');
}

/** @param {ConfigStore} configStore @param {string} key */
async function readDraftTests(configStore, key) {
    return parseTestDocument(await configStore.getSecret(key), true);
}

/**
 * Policies and encrypted test writes share one revision and advisory lock.
 * @param {{orgId: string, row: ShieldDocument | null, next: ShieldDocument, expected: string,
 * plan: Awaited<ReturnType<typeof import('./orgShieldChanges').planOrgChanges>>, activating: boolean,
 * access: ShieldAccess, configStore: ConfigStore}} args
 */
async function saveOrgPolicy({ orgId, row, next, expected, plan, activating, access, configStore }) {
    const key = `org_privacy_shield_${orgId}`;
    const previousTestsKey = row?._draftTestsKey;
    const testsDoc = plan.customTestsDoc;
    const promoteTests = activating && previousTestsKey && access.capabilities.custom_data_types;
    const removeTests = previousTestsKey && !next._draftTestsKey;
    const pruneTests = next.enabled && (plan.custom?.removedIds.length ?? 0) > 0;
    const compareAndSwap = (/** @type {unknown} */ current) => {
        if (revisionFor(current) !== expected) {
            throw conflict('controls_conflict', 'Privacy Shield settings changed. Reload before saving.');
        }
        return next;
    };
    const updateTests = testsDoc || promoteTests || pruneTests;
    if (!updateTests && !removeTests) {
        await configStore.mutateConfig(key, compareAndSwap);
        return;
    }
    const { testsKeyFor } = require('../core/privacy/customData/testsStore');
    await configStore.withConfigGroup(key, async (io) => {
        compareAndSwap(await io.get(key));
        if (!next.enabled && testsDoc) {
            const currentKey = previousTestsKey || testsKeyFor(orgId);
            const current = await io.getSecret(currentKey);
            const previous = parseTestDocument(current, Boolean(previousTestsKey));
            if (!isDeepStrictEqual(testsDoc, previous)) {
                if (previousTestsKey) await io.setSecret(previousTestsKey, '');
                const draftKey = `org_${orgId}_custom_data_tests_draft_${randomUUID()}`;
                await io.setSecret(draftKey, JSON.stringify(testsDoc), orgId);
                next._draftTestsKey = draftKey;
            }
        } else if (next.enabled && updateTests) {
            const source = promoteTests && previousTestsKey ? previousTestsKey : testsKeyFor(orgId);
            const previous = parseTestDocument(await io.getSecret(source), Boolean(promoteTests));
            if (!plan.custom) throw unavailable('shield_access_unavailable', 'Could not validate the saved test data.');
            const typeIds = plan.custom.customDataTypes.map(type => type.id);
            const doc = testsDoc || customTests(configStore).sanitizeTests(previous, { typeIds }).doc;
            await customTests(configStore).writeTestsInGroup(io.setSecret.bind(io), orgId, doc);
            if (promoteTests) delete next._draftTestsKey;
        }
        if (previousTestsKey && !next._draftTestsKey) await io.setSecret(previousTestsKey, '');
        await io.set(key, next);
    });
}

module.exports = {
    revisionFor, editorRevision, auditExemptionsForChange, policyFields, editorPolicy, shieldChanges,
    composePolicy, saveOrgPolicy, readDraftTests, customTests, applyWebClamps, mergeEditorInput, joinExemptions, hasExplicitToolPolicy,
};
