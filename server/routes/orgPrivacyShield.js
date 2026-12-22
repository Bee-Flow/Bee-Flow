// @typecheck strict
/**
 * Organization Privacy Shield API
 *
 * Lets org admins manage regex guardrails that apply to ALL agents
 * and direct chat within their organization.
 *
 * The editor supports both a complete legacy document and a patch. Values
 * omitted by an editor keep their current meaning. Unknown fields are
 * refused unless they are an echo of a legacy document or response.
 */

const { isDeepStrictEqual } = require('node:util');
const { selectedPiiCategories } = require('../core/privacy/customTypes/plan');
const { ALL_PII_CATEGORY_IDS } = require('../core/privacy/piiDetection/categories');
const express = require('express');
const log = require('../telemetry/log');
const router = express.Router();
const configStore = /** @type {typeof import('../stores/configStore') & import('../stores/configStore').ConfigStoreExports} */ (require('../stores/configStore'));
const { readMainPolicy } = require('../core/privacy/shieldAvailability');
const { editorAvailable, readEditorPolicy } = require('./orgShieldAccess');
const userStore = require('../stores/userStore');
const { resolveUserOrgIds } = require('../auth');
const { validate } = require('../core/http/validate');
const { badRequest, conflict, notFound } = require('../core/http/errors');
const { z, typeError } = require('../utils/zod');
const { shieldEntitlements, verifiedHomeShieldAdmin } = require('../core/privacy/shieldEntitlements');
const customShieldDoc = require('../core/privacy/customTypes/shieldDoc');
const { sessionUser } = require('../core/http/sessionUser');
const exemptions = require('../core/privacy/toolPiiExemptions.mts');

// ── What a caller may send ──────────────────────────────────────────
//
// Every value below was read with a fall-back, and the fall-backs are where
// this file lied. Each was a 200 with "saved" on screen:
//
//   - a boolean read as `!!x`: the STRING "false" switched `dlpEnabled`,
//     `showRawPayload` and `webSearchGuardEnabled` ON, and `piiAllowPublicOrgs`
//     read `!== false`, so "false" kept the public-organisation allowlist on;
//   - `attachmentLargeInputPolicy: 'fail_closd'` became **fail_open** — the
//     one fall-back here that runs towards LESS protection;
//   - `dlpScope: 'All'` became 'external', `dlpMode: 'auto-redact'` became
//     'ask', `piiDetectionAction: 'tokenise'` became 'block' (every message
//     with a name in it refused instead of masked);
//   - `piiDetectionConfidenceThreshold: 70` (a percentage) was stored as 70,
//     and no detector ever scores above 1 — detection silently off;
//   - a list that was not a list (`customSensitiveTerms: {…}`) became [],
//     which WIPED the org's own sensitive terms;
//   - `scope: { userInput: true }` switched output scanning off.
//
// Custom terms keep their own reader: an invalid pattern is reported per term
// in `termErrors` while the rest of the shield is saved (the page shows each
// one), so the schema only insists that the list IS a list. The "Your own
// data" types (`customDataTypes`) work the same way with `typeErrors`
// (core/privacy/customTypes/shieldDoc.js); their test sets
// (`customDataTests`) are stored encrypted and apart, never in this row.

/**
 * A body that also accepts no body: Express 5 leaves `req.body` undefined then.
 * @template {import('zod').ZodRawShape} T @param {T} shape
 */
const documentOf = (shape) => z.preprocess(
    (v) => (v === undefined || v === null ? {} : v),
    z.object(shape, { error: typeError({ invalid: 'Send the Privacy Shield settings as a JSON object.' }) }).passthrough(),
);
const flag = (/** @type {string} */ name) => z.boolean({ error: typeError({ invalid: `${name} is true or false.` }) }).optional();
/** @template {readonly string[]} T @param {T} values @param {string} message */
const choice = (values, message) => z.enum(values, { error: () => message }).optional();
/** @param {string} name @param {number} [max] */
const textList = (name, max) => {
    const message = `${name} is a list of text.`;
    const list = z.array(z.string({ error: typeError({ invalid: message }) }), { error: typeError({ invalid: message }) });
    return (max ? list.max(max, `${name} holds at most ${max} entries.`) : list).optional();
};

const SWITCH_TEXT = 'Say whether the Privacy Shield is on: enabled is true or false.';
const THRESHOLD_TEXT = 'piiDetectionConfidenceThreshold is a number between 0.1 and 1 (0.7 is the tested setting).';
const FAIL_TEXT = (/** @type {string} */ name) => `${name} is fail_closed or fail_open.`;
const masterSwitch = z.boolean({ error: SWITCH_TEXT });
const threshold = z.number({ error: typeError({ invalid: THRESHOLD_TEXT }) })
    .min(0.1, THRESHOLD_TEXT).max(1, THRESHOLD_TEXT).optional();

// `scope` was once stored verbatim, so an old row's scope can carry flags no
// runtime reads (`toolInput`, `toolOutput`); its keys get the same echo rule
// as the document's (refuseStrangers below). A flag left out reads as ON, the
// way a scope left out always has — it used to read as OFF.
const SCOPE_TEXT = 'scope says what is scanned: { userInput: true|false, agentOutput: true|false }.';
const scopeFlag = z.boolean({ error: typeError({ invalid: SCOPE_TEXT }) }).optional();
const SCOPE_SHAPE = { userInput: scopeFlag, agentOutput: scopeFlag };
const Scope = z.object(SCOPE_SHAPE, { error: typeError({ invalid: SCOPE_TEXT }) }).passthrough();

const POLICY_TEXT = 'toolPiiPolicy is { external: { blockCategories: [...], appExemptions?: {...} }, internal: { blockCategories: [...], appExemptions?: {...} } }.';
const BlockList = exemptions.toolClassPolicySchema(POLICY_TEXT); // + per-app exceptions: toolPiiExemptions.mts
const ToolPiiPolicy = z.object({
    external: BlockList.optional(),
    internal: BlockList.optional(),
}, { error: typeError({ invalid: POLICY_TEXT }) }).strict();

const ALLOW_TEXT = 'piiAllowTerms is a list of terms (text) that are never treated as personal data.';
const AllowTerm = z.union([
    z.string(),
    // The shape older rows hold; the reader (allowTerms.js) still accepts it.
    z.object({ term: z.string() }).passthrough(),
], { error: () => ALLOW_TEXT });

const ORG_SHAPE = {
    enabled: masterSwitch,
    revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    discardDraft: flag('discardDraft'),
    collectionIds: textList('collectionIds'),
    scope: Scope.optional(),
    action: choice(['delete', 'redact'], 'action is delete or redact.'),
    euModeEnabled: flag('euModeEnabled'),
    webSearchGuardEnabled: flag('webSearchGuardEnabled'),
    disableSearchOnUpload: flag('disableSearchOnUpload'),
    piiDetectionCategories: textList('piiDetectionCategories'),
    piiDetectionConfidenceThreshold: threshold,
    piiDetectionAction: choice(['block', 'tokenize', 'warn'], 'piiDetectionAction is block, tokenize or warn.'),
    piiFailureMode: choice(['fail_closed', 'fail_open'], FAIL_TEXT('piiFailureMode')),
    attachmentLargeInputPolicy: choice(['fail_open', 'fail_closed'], FAIL_TEXT('attachmentLargeInputPolicy')),
    webSearchGuardPiiCategories: textList('webSearchGuardPiiCategories'),
    toolPiiPolicy: ToolPiiPolicy.optional(),
    monitorIntegrations: flag('monitorIntegrations'),
    applyToAutomations: flag('applyToAutomations'),
    privacy_scan_knowledge_bases: flag('privacy_scan_knowledge_bases'),
    dlpEnabled: flag('dlpEnabled'),
    dlpScope: choice(['external', 'all'], 'dlpScope is external or all.'),
    dlpMode: choice(['ask', 'auto_redact', 'block'], 'dlpMode is ask, auto_redact or block.'),
    dlpAlwaysReview: flag('dlpAlwaysReview'),
    dlpFailureMode: choice(['fail_closed', 'fail_open'], FAIL_TEXT('dlpFailureMode')),
    dlpAllowlistedHosts: textList('dlpAllowlistedHosts', 50),
    customSensitiveTerms: z.array(z.unknown(), { error: typeError({ invalid: 'customSensitiveTerms is a list of terms.' }) }).optional(),
    customDataTypes: z.array(z.unknown(), { error: typeError({ invalid: 'customDataTypes is a list of data types.' }) }).optional(),
    customDataTests: z.object({}, { error: typeError({ invalid: 'customDataTests is an object keyed by data type id.' }) }).passthrough().optional(),
    piiAllowTerms: z.array(AllowTerm, { error: typeError({ invalid: ALLOW_TEXT }) }).optional(),
    piiAllowPublicOrgs: flag('piiAllowPublicOrgs'),
    showRawPayload: flag('showRawPayload'),
};
const OrgShieldBody = documentOf(ORG_SHAPE);

const USER_SHAPE = {
    enabled: masterSwitch,
    euModeEnabled: flag('euModeEnabled'),
    disableSearchOnUpload: flag('disableSearchOnUpload'),
    piiDetectionEnabled: flag('piiDetectionEnabled'),
    piiDetectionCategories: textList('piiDetectionCategories'),
    piiDetectionConfidenceThreshold: threshold,
    piiDetectionAction: choice(['block', 'tokenize'], 'piiDetectionAction is block or tokenize.'),
    piiFailureMode: choice(['fail_closed', 'fail_open'], FAIL_TEXT('piiFailureMode')),
    showRawPayload: flag('showRawPayload'),
};
const UserShieldBody = documentOf(USER_SHAPE);

// Keys the GET answers with that are the SERVER's to write. A client that
// sends the document back verbatim sends these too; they are ignored.
const ECHOED = new Set(['patternCollections', 'stalenessWarnings', 'clamped_fields', 'clamped_tier', 'updatedAt', 'updatedBy', 'implicitDefault', 'hasDraft', 'draftFields', 'capabilities', 'partialFailures']);

/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ShieldPolicy} ShieldPolicy */
/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ShieldDocument} ShieldDocument */
/** @typedef {import('../core/privacy/shieldPolicyTypes.mts').ShieldDefaults} ShieldDefaults */
const { collectionOptions } = require('../usecases/orgShieldSafeguards');
const { emptyPlan, planOrgChanges } = require('../usecases/orgShieldChanges');
const { revisionFor, editorRevision, auditExemptionsForChange, editorPolicy, policyFields, shieldChanges, composePolicy, saveOrgPolicy,
    readDraftTests, customTests, applyWebClamps } = require('../usecases/orgPrivacyShieldDocument');

/**
 * The org's test sets for a response, or undefined when they cannot be read.
 * Undefined, not `{}`: a page that got `{}` would save `{}` back and wipe
 * sets that only failed to load this once.
 * @param {string} orgId
 * @param {unknown[] | undefined} types
 * @param {string} [key]
 */
async function _readTestsForResponse(orgId, types, key = undefined) {
    if (!types) return undefined;
    if (!types.length) return {};
    const visible = new Set(types.flatMap(type => type && typeof type === 'object' && 'id' in type && typeof type.id === 'string' ? [type.id] : []));
    try {
        const tests = key ? await readDraftTests(configStore, key) : await customTests(configStore).readTests(orgId);
        return Object.fromEntries(Object.entries(tests || {}).filter(([id]) => visible.has(id)));
    } catch (e) {
        log.warn(`[OrgPrivacyShield] test sets for org ${orgId} could not be read: ${e.message}`);
        return undefined;
    }
}

/**
 * Refuse a key nobody reads, unless it is an echo of the stored row.
 * Throws the same 400 `validate` answers with, naming every stranger.
 * @param {object | undefined} body
 * @param {unknown} stored
 * @param {Record<string, unknown>} shape  the schema's keys
 * @param {string} [where]
 */
function refuseStrangers(body, stored, shape, where = 'body') {
    const has = (/** @type {unknown} */ obj, /** @type {string} */ k) => !!obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, k);
    const strangers = Object.keys(body || {}).filter((k) => !has(shape, k) && !ECHOED.has(k) && !has(stored, k));
    if (!strangers.length) return;
    const name = (/** @type {string} */ k) => (where === 'body' ? k : `${where.slice('body.'.length)}.${k}`);
    const details = strangers.map((k) => ({ path: `${where}.${k}`, message: `${name(k)} is not a Privacy Shield setting.` }));
    throw badRequest('invalid_request', details[0].message, details);
}

// Lazy: keeps the licence module (it depends on stores/userStore, which some
// test fixtures stub) out of the route's import chain at boot.
/** @type {typeof import('../license') | null} */
let _license = null;
function _licenseModule() {
    if (!_license) _license = require('../license');
    return _license;
}

// The canonical gate: verifies the user still exists (cached 5s), destroys deleted-user sessions.
const { requireAuth } = require('../auth/permissions');

// "Your own data" test bench (assistant, test, tune): its own router, every
// route gated there (auth, rate limit, org admin, target-org licence).
router.use('/:orgId/custom-data', require('./orgCustomData'));
router.use('/:orgId/app-exemption-apps', require('./orgPrivacyShieldApps'));

/**
 * Check if the current user is an admin for the given org.
 * Super admins (platform role=admin) can manage any org.
 * Org admins = users whose group belongs to the org AND group has admin role/permission.
 */
const { isOrgAdminForOrg: isOrgAdmin } = require('../auth/permissions');

/** @param {ShieldDocument | null} row @param {Awaited<ReturnType<typeof shieldEntitlements>>['capabilities']} capabilities */
function editorMetadata(row, capabilities) {
    const draft = row?._draft || {};
    const draftFields = Object.keys(shieldChanges(draft, ORG_SHAPE)).filter(key => {
        if (['customDataTypes', 'customSensitiveTerms'].includes(key)) return capabilities.custom_data_types;
        if (['webSearchGuardEnabled', 'webSearchGuardPiiCategories'].includes(key)) return capabilities.web_search_guard;
        if (key === 'toolPiiPolicy') return capabilities.web_search_guard || !!draft.toolPiiPolicy?.internal;
        if (key === 'piiDetectionAction' && draft[key] === 'tokenize') return capabilities.pii_tokenize;
        return true;
    });
    if (row?._draftTestsKey && capabilities.custom_data_types) draftFields.push('customDataTests');
    return { revision: editorRevision(row, capabilities), draftFields, hasDraft: Boolean(Object.keys(draft).length || row?._draftTestsKey), capabilities };
}

/**
 * @param {string} orgId
 * @param {ShieldDocument | null} stored
 * @param {Awaited<ReturnType<typeof shieldEntitlements>>} access
 */
async function configForEditor(orgId, stored, { tier, capabilities }) {
    const ai = await configStore.getConfig('ai');
    const config = stored ? editorPolicy(stored) : defaultEditorConfig(ai);
    const responseConfig = structuredClone(config);
    if (config.collectionIds?.length) addRuleWarnings(responseConfig, ai);
    responseConfig.patternCollections = collectionOptions(ai);
    responseConfig.piiDetectionCategories = selectedPiiCategories(responseConfig) ?? [...ALL_PII_CATEGORY_IDS];
    const clampedFields = clampEditorConfig(responseConfig, stored, capabilities);
    clampedFields.push(...customShieldDoc.applyToGetResponse(responseConfig, { orgId, stored: config, featureEnabled: capabilities.custom_data_types }));
    if (capabilities.custom_data_types) {
        const tests = await _readTestsForResponse(orgId, responseConfig.customDataTypes, stored?.enabled === true ? undefined : stored?._draftTestsKey);
        if (tests !== undefined) responseConfig.customDataTests = tests;
    }
    if (clampedFields.length) {
        responseConfig.clamped_fields = clampedFields;
        responseConfig.clamped_tier = tier;
    }
    return { ...responseConfig, ...editorMetadata(stored, capabilities) };
}

/** @param {ShieldDefaults | null} ai @returns {ShieldPolicy} */
function defaultEditorConfig(ai) {
    return {
        enabled: false,
        collectionIds: [],
        scope: { userInput: true, agentOutput: true },
        action: 'delete',
        euModeEnabled: false,
        piiDetectionCategories: ai?.piiDetectionCategories || [],
        piiDetectionConfidenceThreshold: 0.7,
        piiDetectionAction: 'block',
        piiFailureMode: 'fail_closed',
        attachmentLargeInputPolicy: 'fail_open',
        webSearchGuardPiiCategories: [],
        toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: [] } },
        monitorIntegrations: false,
        applyToAutomations: true,
        // Stated explicitly rather than left undefined: the runtime treats an
        // absent value as ON, so a UI that rendered `undefined` would show
        // "off" for a list that is actually active — a lie about what the
        // shield is doing.
        piiAllowTerms: [],
        piiAllowPublicOrgs: true,
    };

}

/** @param {ShieldPolicy} config @param {ShieldDocument | null} stored @param {Awaited<ReturnType<typeof shieldEntitlements>>['capabilities']} capabilities */
function clampEditorConfig(config, stored, capabilities) {
    const clampedFields = applyWebClamps(config, capabilities.web_search_guard);
    if (!capabilities.web_search_guard) {
        config.webSearchGuardEnabled = false;
        config.webSearchGuardPiiCategories = [];
    }
    if (!capabilities.pii_tokenize && stored?.enabled !== true &&
        stored?._draft?.piiDetectionAction === 'tokenize' && stored.piiDetectionAction !== 'tokenize') {
        config.piiDetectionAction = stored.piiDetectionAction || 'block';
        clampedFields.push('piiDetectionAction');
    }
    return clampedFields;
}

/** @param {ShieldPolicy} config @param {ShieldDefaults | null} ai */
function addRuleWarnings(config, ai) {
    if (!config.collectionIds?.length) return;
    const { resolveRegexCollections } = require('../core/privacy/regexCollections.mts');
    const { stalenessWarnings } = resolveRegexCollections(config.collectionIds, ai?.regexGuardrails);
    if (stalenessWarnings.length) config.stalenessWarnings = stalenessWarnings;
}

// GET /:orgId — get shield config
router.get('/:orgId', requireAuth, async (/** @type {import('express').Request<{ orgId: string }>} */ req, /** @type {import('express').Response} */ res) => {
    const { orgId } = req.params;
    // Must be member of org or super admin
    const orgIds = await resolveUserOrgIds(req);
    const isMember = orgIds === null || (orgIds && orgIds.has(orgId));
    if (!isMember) return res.status(403).json({ error: 'Not a member of this organization' });

    // Members see only what the personal settings screen needs. Lists of
    // sensitive terms, rules, exemptions and saved examples belong to admins.
    if (!await isOrgAdmin(req, orgId)) {
        const shield = await require('../core/privacy/orgShield').resolveOrgShield(orgId);
        return res.json(shield ? {
            enabled: true,
            piiDetectionAction: shield.piiDetectionAction,
            euModeEnabled: shield.euModeEnabled,
            applyToAutomations: shield.applyToAutomations,
        } : { enabled: false });
    }

    const stored = await readMainPolicy(orgId, configStore);
    if (!editorAvailable(req, stored) && !await verifiedHomeShieldAdmin(req, orgId, userStore, isOrgAdmin)) return res.json({ enabled: false });
    res.json(await configForEditor(orgId, stored, await shieldEntitlements(orgId, _licenseModule())));
});

// PUT /:orgId — save shield config (org admin or super admin only)
router.put('/:orgId', requireAuth, validate({ body: OrgShieldBody }), async (req, /** @type {import('express').Response} */ res) => {
    const { orgId } = req.params;
    if (!(await isOrgAdmin(req, orgId))) {
        return res.status(403).json({ error: 'Only organization admins can manage the privacy shield' });
    }
    const row = await readMainPolicy(orgId, configStore);
    if (!editorAvailable(req, row) && !await verifiedHomeShieldAdmin(req, orgId, userStore, isOrgAdmin)) throw notFound();
    const effective = row ? policyFields(row) : defaultEditorConfig(await configStore.getConfig('ai'));
    const storedRow = row ? editorPolicy(row) : effective;
    const expected = revisionFor(row);
    const { revision, discardDraft } = req.body;
    const enabled = req.body.enabled;
    const activating = enabled && effective.enabled !== true;
    const managed = Boolean(revision || row?._managedRevision || effective.enabled !== true);
    const access = await shieldEntitlements(orgId, _licenseModule());
    const { capabilities } = access;
    if (managed && revision !== editorRevision(row, capabilities)) {
        throw conflict('controls_conflict', 'Privacy Shield settings changed. Reload before saving.');
    }
    refuseStrangers(req.body, storedRow, ORG_SHAPE);
    refuseStrangers(req.body.scope, storedRow.scope, SCOPE_SHAPE, 'body.scope');
    const changes = shieldChanges(req.body, ORG_SHAPE);
    if (discardDraft && (effective.enabled === true || enabled || Object.keys(changes).length)) {
        throw badRequest('invalid_request', 'Discard a draft with the Privacy Shield off and without other edits.');
    }
    const plan = discardDraft
        ? emptyPlan()
        : await planOrgChanges({ orgId, changes, storedRow, effective, activating, access, configStore, schema: OrgShieldBody, fields: ORG_SHAPE, userId: sessionUser(req).id });
    const { patch, termErrors, typeErrors, clampedFields } = plan;
    const next = composePolicy({ orgId, row, effective, patch, enabled, discardDraft, managed, capabilities, echoed: ECHOED, userId: sessionUser(req).id });
    /** @type {string[]} */
    const warnings = [];
    await saveOrgPolicy({ orgId, row, next, expected, plan, activating, access, configStore });

    const effectiveChanged = effective.enabled !== enabled && (enabled || effective.enabled === true)
        || (enabled && Object.keys(patch).some(key => !isDeepStrictEqual(effective[key], next[key])));
    if (effectiveChanged) {
        for (const line of auditExemptionsForChange(orgId, sessionUser(req).id, effective, next, capabilities)) log.info(line);
        await publishOrgPolicy(orgId, warnings);
    }
    const revisionSaved = revisionFor(next);
    const updatedKeys = [...new Set([...Object.keys(patch), ...(changes.customDataTests !== undefined ? ['customDataTests'] : [])])];
    if (effective.enabled !== enabled) updatedKeys.push('enabled');
    if (discardDraft) updatedKeys.push('discardDraft');
    log.info(`[OrgPrivacyShield] org=${orgId} actor=${sessionUser(req).id} revision=${revisionSaved} updated=${updatedKeys.join(',')}`);
    const config = await configForEditor(orgId, next, access);
    res.json({
        ok: !warnings.length && !termErrors.length && !typeErrors.length,
        config, termErrors, typeErrors,
        ...(warnings.length ? { partialFailures: warnings } : {}),
        ...(clampedFields.length ? { clamped_fields: clampedFields, clamped_tier: access.tier } : {}),
    });
});

/** @param {string} orgId @param {string[]} warnings */
async function publishOrgPolicy(orgId, warnings) {
    try {
        await require('../core/privacy/orgShield').resolveOrgShield(orgId);
    } catch (err) {
        bestEffort('routes/orgPrivacyShield:publishPolicy', err);
        warnings.push('Privacy Shield settings were saved, but the runtime state could not be refreshed.');
    }
    try {
        const events = require('../compliance/events');
        events.emit(events.EVENTS.DLP_CONFIG_CHANGED, { orgId });
    } catch (err) { bestEffort('routes/orgPrivacyShield:emitPolicy', err); }
}

// Only administrators may inspect the effective document and migration metadata.
router.get('/:orgId/effective', requireAuth, async (/** @type {import('express').Request<{ orgId: string }>} */ req, /** @type {import('express').Response} */ res) => {
    const { orgId } = req.params;
    const orgIds = await resolveUserOrgIds(req);
    const isMember = orgIds === null || (orgIds && orgIds.has(orgId));
    if (!isMember) return res.status(403).json({ error: 'Not a member of this organization' });

    if (!await isOrgAdmin(req, orgId)) return res.status(403).json({ error: 'Forbidden' });

    const raw = await readEditorPolicy(req, orgId, configStore, { activeOnly: true });
    const { resolveOrgShield } = require('../core/privacy/orgShield');
    const resolved = await resolveOrgShield(orgId);
    const summary = resolved ? {
        shieldEnabled: resolved.enabled,
        piiEnabled: resolved.enabled,
        piiCategoriesCount: (resolved.piiDetectionCategories || []).length,
        piiConfidenceThreshold: resolved.piiDetectionConfidenceThreshold,
        piiConfidenceWarning: resolved.piiDetectionConfidenceThreshold >= 0.85
            ? 'Threshold is unusually high; the detector may return scores below this value. Lower to 0.70 if PII does not fire.'
            : null,
        dlpEnabled: resolved.dlpEnabled,
        privacyScanEnabled: resolved.privacyScanEnabled,
        privacyAction: resolved.privacyAction,
        privacyScope: resolved.privacyScope,
        customTermsCount: (resolved.customSensitiveTerms || []).length,
        customTypesCount: (resolved.customDataTypes || []).length,
        stalenessWarnings: resolved.stalenessWarnings || [],
    } : { shieldEnabled: false };

    const rawShape = raw && typeof raw === 'object' ? {
        hasPrivacyScanEnabled: 'privacyScanEnabled' in raw,
        hasAzurePiiEnabled: 'azurePiiEnabled' in raw,
        hasDlpEnabled: 'dlpEnabled' in raw,
        hasPiiDetectionAction: 'piiDetectionAction' in raw,
        hasDlpMode: 'dlpMode' in raw,
        legacyShape: ('azurePiiEnabled' in raw || 'piiDetectionAction' in raw) && !('privacyScanEnabled' in raw),
        updatedAt: raw.updatedAt || null,
        updatedBy: raw.updatedBy || null,
    } : null;

    res.json({ orgId, summary, rawShape, resolved });
});


// ═══════════════════════════════════════
//  User-level Privacy Shield (Consumer Accounts)
// ═══════════════════════════════════════

// Secure by default — shared with the runtime resolver and the
// consumer signup paths so the panel can never drift from what actually runs.
const { USER_SHIELD_DEFAULTS } = require('../core/privacy/userShieldDefaults');
const { bestEffort } = require('../utils/bestEffort');

// GET /user/guard-status — is PII detection actually able to run?
//
// The personal Privacy panel used to give no indication whether the PII Guard
// service exists, so "shield on, guard not configured" looked identical to
// "shield on and working" while `detectPii()` quietly failed open. Two
// segments so it can't be swallowed by the `/:orgId` route above.
router.get('/user/guard-status', requireAuth, async (req, res) => {
    try {
        const { getGuardEndpoint } = require('../core/privacy/piiDetection');
        const endpoint = await getGuardEndpoint();
        if (!endpoint?.url) {
            return res.json({ configured: false, reachable: false });
        }
        const { probeGuardHealth } = require('../services/guardInstaller');
        const health = await probeGuardHealth(endpoint.url, endpoint.apiKey);
        res.json({ configured: true, reachable: !!health });
    } catch (e) {
        // Never break the settings page over a status probe.
        log.warn('[UserPrivacyShield] guard-status probe failed:', e.message);
        res.json({ configured: false, reachable: false });
    }
});

// GET /user/me — get user-level shield config (consumer accounts)
router.get('/user/me', requireAuth, async (req, res) => {
    const userId = sessionUser(req).id;
    const stored = await configStore.getConfig(`user_privacy_shield_${userId}`);
    if (stored) {
        return res.json({ ...USER_SHIELD_DEFAULTS, ...stored });
    }
    // Include the former Startup Agent preference until the first manual save.
    const legacyEu = await configStore.getConfig(`user_eu_mode_${userId}`);
    if (legacyEu === true) {
        return res.json({ ...USER_SHIELD_DEFAULTS, enabled: true, euModeEnabled: true, implicitDefault: true });
    }
    // `implicitDefault` tells the panel these values are the secure
    // defaults in force rather than a saved choice, so it can
    // label them instead of pretending the user configured them.
    res.json({ ...USER_SHIELD_DEFAULTS, implicitDefault: true });
});

// PUT /user/me — save user-level shield config (consumer accounts)
router.put('/user/me', requireAuth, validate({ body: UserShieldBody }), async (req, res) => {
    const userId = sessionUser(req).id;
    refuseStrangers(req.body, await configStore.getConfig(`user_privacy_shield_${userId}`), USER_SHAPE);
    const {
        enabled, euModeEnabled, disableSearchOnUpload,
        piiDetectionEnabled, piiDetectionCategories,
        piiDetectionConfidenceThreshold, piiDetectionAction, piiFailureMode,
        showRawPayload,
    } = req.body;

    // The schema holds it to 0.1–1. It used to be CLAMPED there, and a
    // clamp runs the wrong way for this number: `70` (a percentage) became
    // 1, the setting at which the detector finds almost nothing.
    const threshold = typeof piiDetectionConfidenceThreshold === 'number' ? piiDetectionConfidenceThreshold : 0.7;

    const config = {
        enabled: !!enabled,
        euModeEnabled: !!euModeEnabled,
        disableSearchOnUpload: !!disableSearchOnUpload,
        piiDetectionEnabled: piiDetectionEnabled !== false,
        piiDetectionCategories: Array.isArray(piiDetectionCategories) ? piiDetectionCategories : [],
        piiDetectionConfidenceThreshold: threshold,
        piiDetectionAction: piiDetectionAction && ['block', 'tokenize'].includes(piiDetectionAction) ? piiDetectionAction : 'tokenize',
        piiFailureMode: piiFailureMode === 'fail_open' ? 'fail_open' : 'fail_closed',
        showRawPayload: !!showRawPayload,
        updatedAt: new Date().toISOString(),
        updatedBy: userId,
    };

    await configStore.setConfig(`user_privacy_shield_${userId}`, config);
    log.info(`[UserPrivacyShield] Saved config for user ${userId}`);
    res.json({ ok: true, config });
});

module.exports = router;
