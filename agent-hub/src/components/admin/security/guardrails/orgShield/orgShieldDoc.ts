import { deepEqual } from '@/utils/deepEqual';
import { changedSafeguards, readSafeguards, type SafeguardFields } from './safeguardFields';
import type { CustomDataType, TestsDoc } from './ownData/ownDataModel';
import { isCustomTypeId } from './ownData/ownDataModel';

/**
 * The org shield document ⇄ the fields this page edits. Pure.
 *
 * Extracted from useOrgShield so the two directions can be tested without a
 * render, and so the hook stays about state and I/O.
 */

export type ShieldDoc = Record<string, unknown>;
type Doc = ShieldDoc;

export interface ShieldCapabilities {
    pii_tokenize: boolean;
    web_search_guard: boolean;
    custom_data_types: boolean;
    advanced_usage_monitoring: boolean;
}

export function capabilitiesOf(doc: Doc | null): ShieldCapabilities {
    const data = doc?.capabilities as Partial<ShieldCapabilities> | undefined;
    return {
        pii_tokenize: data?.pii_tokenize === true,
        web_search_guard: data?.web_search_guard === true,
        custom_data_types: data?.custom_data_types === true,
        advanced_usage_monitoring: data?.advanced_usage_monitoring === true,
    };
}

/**
 * Per app, the kinds a tool class blocks that this app may receive anyway
 * (server: core/privacy/toolPiiExemptions.mts). appId → category ids.
 */
export type AppExemptions = Record<string, string[]>;

/** One tool class: what it holds back, and the per-app exceptions to that. */
export interface ToolClassPolicy {
    blockCategories: string[];
    /** Absent on a class the page did not load from a document (a test, the own-data bench). */
    appExemptions?: AppExemptions;
}

export interface ToolPiiPolicy {
    external: ToolClassPolicy;
    internal: ToolClassPolicy;
}

/** A stored `appExemptions` as the page edits it: string lists only. Always an object, so the save always states it. */
function normaliseAppExemptions(v: unknown): AppExemptions {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: AppExemptions = {};
    for (const [appId, cats] of Object.entries(v as Record<string, unknown>)) {
        if (Array.isArray(cats)) out[appId] = cats.filter((c): c is string => typeof c === 'string');
    }
    return out;
}

export interface ShieldFields {
    enabled: boolean;
    euModeEnabled: boolean;
    webSearchGuard: boolean;
    disableSearchOnUpload: boolean;
    monitorIntegrations: boolean;
    applyToAutomations: boolean;
    dlpEnabled: boolean;
    dlpScope: 'external' | 'all';
    dlpMode: 'ask' | 'auto_redact' | 'block';
    dlpAlwaysReview: boolean;
    customDataTypes: CustomDataType[];
    /** `null` when the server did not send the tests: a non-admin, or a plan without the feature. */
    customDataTests: TestsDoc | null;
    piiAllowTerms: string[];
    piiAllowPublicOrgs: boolean;
    toolPiiPolicy: ToolPiiPolicy;
    piiCategories: string[];
    piiConfidenceThreshold: number;
    piiAction: string;
    safeguards: SafeguardFields;
    scanKnowledgeBases: boolean;
    showRawPayload: boolean;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Stored types, keeping only entries that carry a usable id. */
function typesOf(data: Doc): CustomDataType[] {
    return asList(data.customDataTypes)
        .filter((t): t is CustomDataType => !!t && typeof t === 'object' && isCustomTypeId((t as CustomDataType).id));
}

function testsOf(data: Doc): TestsDoc | null {
    const v = data.customDataTests;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as TestsDoc) : null;
}

/**
 * The server document → the field values this page edits.
 *
 * Shared by the state-setting path and the dirty-state snapshot so the two can
 * never disagree about what "unchanged" means. If a snapshot were built from
 * the raw document while state came from a normalised copy, the form would read
 * as dirty the instant it loaded.
 *
 * `builtInIds` filters the category lists, so a typo or a retired category
 * never renders as a tick that does nothing. The org's OWN type ids are kept
 * as well: they are how "Your own data" switches travel, and filtering them
 * out here would delete every one of them on the next save.
 */
export function normaliseDoc(data: Doc, builtInIds: ReadonlySet<string>): ShieldFields {
    const tpp = (data.toolPiiPolicy || {}) as Partial<ToolPiiPolicy>;
    const customDataTypes = typesOf(data);
    const ownIds = new Set(customDataTypes.map(t => t.id));
    const keep = (id: unknown): id is string => typeof id === 'string' && (builtInIds.has(id) || ownIds.has(id));
    return {
        enabled: !!data.enabled,
        euModeEnabled: !!data.euModeEnabled,
        webSearchGuard: !!data.webSearchGuardEnabled,
        disableSearchOnUpload: !!data.disableSearchOnUpload,
        monitorIntegrations: !!data.monitorIntegrations,
        applyToAutomations: data.applyToAutomations !== false,
        dlpEnabled: !!data.dlpEnabled,
        dlpScope: data.dlpScope === 'all' ? 'all' : 'external',
        dlpMode: (['ask', 'auto_redact', 'block'] as const).find(m => m === data.dlpMode) || 'ask',
        dlpAlwaysReview: !!data.dlpAlwaysReview,
        customDataTypes,
        customDataTests: testsOf(data),
        // Older rows may hold `{ term }` objects; the UI edits bare strings.
        piiAllowTerms: asList(data.piiAllowTerms)
            .map(v => (typeof v === 'string' ? v : (v as { term?: unknown })?.term))
            .filter((v): v is string => typeof v === 'string' && !!v.trim())
            .map(v => v.trim()),
        piiAllowPublicOrgs: data.piiAllowPublicOrgs !== false,
        // The exceptions travel whole: the save always states them, so the
        // page is the one writer of a class's exceptions (an absent key on
        // the server means "keep the stored ones", for clients that do not
        // know them).
        toolPiiPolicy: {
            external: { blockCategories: asList(tpp.external?.blockCategories).filter(keep), appExemptions: normaliseAppExemptions(tpp.external?.appExemptions) },
            internal: { blockCategories: asList(tpp.internal?.blockCategories).filter(keep), appExemptions: normaliseAppExemptions(tpp.internal?.appExemptions) },
        },
        piiCategories: asList(data.piiDetectionCategories).filter(keep),
        piiConfidenceThreshold: typeof data.piiDetectionConfidenceThreshold === 'number' ? data.piiDetectionConfidenceThreshold : 0.7,
        piiAction: typeof data.piiDetectionAction === 'string' && data.piiDetectionAction ? data.piiDetectionAction : 'block',
        safeguards: readSafeguards(data),
        // Defaults ON, like the server (core/kb/ingestPrivacy.scanEnabledFor):
        // switching Privacy Shield on did not mean "except the documents you
        // keep forever and quote to customers". `undefined` is a row saved
        // before this setting existed, not a deliberate off.
        scanKnowledgeBases: data.privacy_scan_knowledge_bases !== false,
        showRawPayload: !!data.showRawPayload,
    };
}

/**
 * The PUT body: the loaded document with this page's fields laid over it.
 *
 * The spread of `base` is the whole point (see `loadedDocRef` in the hook):
 * a key this page has never heard of survives a save it was never part of.
 * Response-only keys are stripped first: echoing `clamped_fields` back would
 * persist a transient plan note into the row, and `updatedAt`/`updatedBy`
 * are the server's to write.
 *
 * ── Your own data ─────────────────────────────────────────────────────────
 * A server that knows `customDataTypes` always sends it. Against such a
 * server the page sends its types and stops sending `customSensitiveTerms`:
 * the server writes that key itself as a mirror of the words and patterns,
 * and echoing the old mirror back beside the new list would ask it to
 * migrate the same terms a second time. Against an older server (no
 * `customDataTypes` in the document) the old key rides through untouched,
 * exactly as before.
 *
 * `customDataTests` is sent only when the server sent it: absent means
 * "unchanged", and a caller who may not read the tests must not overwrite
 * them with an empty object.
 */
export function buildPayload(doc: Doc | null, f: ShieldFields): Doc {
    const {
        clamped_fields: _cf, clamped_tier: _ct, stalenessWarnings: _sw, patternCollections: _pc,
        updatedAt: _ua, updatedBy: _ub, capabilities: _caps,
        revision: _rev, hasDraft: _hasDraft, draftFields: _draftFields,
        ...base
    } = doc || {};
    const payload: Doc = {
        ...base,
        ...changedSafeguards(base, f.safeguards),
        enabled: f.enabled,
        euModeEnabled: f.euModeEnabled,
        webSearchGuardEnabled: f.webSearchGuard,
        disableSearchOnUpload: f.disableSearchOnUpload,
        monitorIntegrations: f.monitorIntegrations,
        applyToAutomations: f.applyToAutomations,
        toolPiiPolicy: f.toolPiiPolicy,
        piiDetectionCategories: f.piiCategories,
        piiDetectionConfidenceThreshold: f.piiConfidenceThreshold,
        piiDetectionAction: f.piiAction,
        privacy_scan_knowledge_bases: f.scanKnowledgeBases,
        // A legacy full-document save has to clear an unavailable reveal
        // setting. Managed edits leave untouched values out of the request.
        showRawPayload: typeof _rev === 'string' || f.piiAction === 'tokenize' ? f.showRawPayload : false,
        dlpEnabled: f.dlpEnabled,
        dlpScope: f.dlpScope,
        dlpMode: f.dlpMode,
        dlpAlwaysReview: f.dlpAlwaysReview,
        piiAllowTerms: f.piiAllowTerms,
        piiAllowPublicOrgs: f.piiAllowPublicOrgs,
    };
    if (Array.isArray(base.customDataTypes)) {
        payload.customDataTypes = f.customDataTypes;
        delete payload.customSensitiveTerms;
    }
    if (f.customDataTests !== null) payload.customDataTests = f.customDataTests;
    else delete payload.customDataTests;
    return payload;
}

/** A versioned edit sends only changed controls. Legacy servers need their full document. */
export function buildShieldEdit(doc: Doc, snapshot: Doc, form: Doc, discardDraft = false): Doc {
    if (typeof doc.revision !== 'string') return form;
    const revision = doc.revision;
    const patch: Doc = { enabled: form.enabled, revision };
    if (discardDraft) return { ...patch, enabled: false, discardDraft: true };
    const limits = capabilitiesOf(doc);
    for (const [key, value] of Object.entries(form)) {
        if (key !== 'toolPiiPolicy' && !deepEqual(value, snapshot[key])) patch[key] = value;
    }
    const tools = changedToolClasses(snapshot.toolPiiPolicy as ToolPiiPolicy, form.toolPiiPolicy as ToolPiiPolicy, limits.web_search_guard);
    if (Object.keys(tools).length) patch.toolPiiPolicy = tools;
    if (!limits.web_search_guard) omitWebSearchGuard(patch);
    if (!limits.pii_tokenize && patch.piiDetectionAction === 'tokenize') delete patch.piiDetectionAction;
    if (patch.piiDetectionAction && patch.piiDetectionAction !== 'tokenize' && snapshot.showRawPayload === true) {
        patch.showRawPayload = false;
    }
    if (!limits.custom_data_types) delete patch.customDataTests;
    return patch;
}


function changedToolClasses(before: ToolPiiPolicy, after: ToolPiiPolicy, canEditExternal: boolean): Partial<ToolPiiPolicy> {
    const tools: Partial<ToolPiiPolicy> = {};
    if (!deepEqual(before.internal, after.internal)) tools.internal = after.internal;
    if (canEditExternal && !deepEqual(before.external, after.external)) tools.external = after.external;
    return tools;
}

function omitWebSearchGuard(patch: Doc) {
    delete patch.webSearchGuardEnabled;
    delete patch.webSearchGuardPiiCategories;
}
