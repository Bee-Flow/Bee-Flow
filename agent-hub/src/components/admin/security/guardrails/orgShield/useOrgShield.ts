import { useState, useEffect, useEffectEvent, useCallback, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { refreshShieldAccess, useOrgShieldPolicyQuery } from '@/api/queries/orgShieldPolicy';
import { describeClampsOnLoad, describeSaveResult } from './orgShieldClamps';
import { dirtyStages as computeDirtyStages } from './orgShieldDirty';
import { buildPayload, normaliseDoc } from './orgShieldDoc';
import type { ShieldFields, ToolPiiPolicy } from './orgShieldDoc';
import type { ShieldEnvironment } from './useShieldEnvironment';
import useShieldFields, { type ShieldFieldsState } from './useShieldFields';
import { piiCategoriesLocalized } from '@/config/piiCategories';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { deepEqual } from '@/utils/deepEqual';
import useConfirm from '@/components/shared/useConfirm';
import { RefusedError, errorBody } from '@/api/mutate';
import { type ApiBody, apiRequest } from '@/api/typedRequest';

type Doc = Record<string, unknown>;

/** The save bar's line; `tabs` names the panes a warning concerns. */
interface ShieldMessage {
    type: 'success' | 'warning' | 'error';
    text: string;
    tabs?: string[];
}

/** What a save resolves to, for the caller that wants to react to it. */
export interface ShieldSaveResult {
    ok: boolean;
    error?: string;
    clamped?: string[];
    termErrors?: unknown[];
    typeErrors?: unknown[];
}

/** Who last saved this policy and when (server-written provenance). */
type ShieldMeta = { updatedAt: string | null; updatedBy: string | null };

interface UseOrgShieldOptions {
    selectedOrgId: string;
    onSelect: (orgId: string) => void;
    env: ShieldEnvironment;
}

/**
 * The shield document and its baseline. `loadedDoc` is the server's document,
 * verbatim, exactly as it was loaded: every save is layered ON TOP of it
 * rather than assembled from the form fields.
 *
 * Why: the PUT handler rebuilds the whole row from the request body, so a key
 * this page does not send comes back as its default. This page did not send
 * `customSensitiveTerms`, `dlpFailureMode`, `dlpAllowlistedHosts`
 * or `attachmentLargeInputPolicy` — so every admin save silently wiped the
 * org's own sensitive terms and reset four policies nobody touched. Keeping
 * the raw document means a field this page has never heard of (including one
 * added in a future release) survives a save it was never part of. `null`
 * also doubles as "we do not have a trustworthy document" — see `canSave`.
 *
 * `snapshot` is the payload as it was at load / last successful save; dirty
 * tracking compares against it and nothing else may write it. `version` is
 * bumped whenever either ref is written: both are refs, so without it a memo
 * keyed on form state alone would keep the old answer after a save that
 * changed the baseline but no field.
 */
function useShieldBaseline() {
    const loadedDocRef = useRef<Doc | null>(null);
    const snapshotRef = useRef<Doc | null>(null);
    const [snapshotVersion, setSnapshotVersion] = useState(0);
    const bump = useCallback(() => setSnapshotVersion(v => v + 1), []);
    return { loadedDocRef, snapshotRef, snapshotVersion, bump };
}

type Baseline = ReturnType<typeof useShieldBaseline>;

/**
 * Refresh / close with pending edits. In-app navigation cannot be guarded —
 * there is no router to hook — so this covers what it can and nothing
 * pretends otherwise.
 */
function useBeforeUnloadWhileDirty(isDirty: boolean) {
    useEffect(() => {
        if (!isDirty) return undefined;
        const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [isDirty]);
}

interface FetchShieldArgs {
    categories: ReturnType<typeof piiCategoriesLocalized>;
    applyFields: ShieldFieldsState['applyFields'];
    t: TranslateFn;
    bump: Baseline['bump'];
    loadedDocRef: Baseline['loadedDocRef'];
    snapshotRef: Baseline['snapshotRef'];
    setShieldLoading: Dispatch<SetStateAction<boolean>>;
    setLoadError: Dispatch<SetStateAction<{ status: number } | null>>;
    setMeta: Dispatch<SetStateAction<ShieldMeta>>;
    setMessage: Dispatch<SetStateAction<ShieldMessage | null>>;
}

function applyLoadedPolicy(data: Doc, state: FetchShieldArgs) {
    const fields = normaliseDoc(data, new Set(state.categories.map(c => c.id)));
    state.loadedDocRef.current = data;
    state.snapshotRef.current = buildPayload(data, fields);
    state.applyFields(fields);
    state.setMeta({
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
        updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : null,
    });
    // Explain any changes the server made to match the organisation's plan.
    if (Array.isArray(data.clamped_fields) && data.clamped_fields.length > 0) {
        state.setMessage({ type: 'warning', text: describeClampsOnLoad(data.clamped_fields, state.t) });
    } else {
        state.setMessage(null);
    }
}

// The parent keys the form by organisation. React Query cancels its read
// on exit. A submitted write still belongs to the original organisation.
function useFetchShield(orgId: string, state: FetchShieldArgs) {
    const { data, error, isPending } = useOrgShieldPolicyQuery(orgId);
    const mounted = useRef(false);
    const adopt = useEffectEvent(() => {
        try {
            if (data) applyLoadedPolicy(data, state);
            else state.setLoadError({ status: error instanceof RefusedError ? error.status : data === null ? 404 : 0 });
        } catch {
            state.setLoadError({ status: 0 });
        } finally {
            state.setShieldLoading(false);
            state.bump();
        }
    });
    useEffect(() => {
        mounted.current = true;
        if (!isPending) adopt();
        return () => { mounted.current = false; };
    }, [isPending]);
    return useCallback(() => mounted.current, []);
}

function refuseSave(error: RefusedError, setLoadError: FetchShieldArgs['setLoadError'], setMessage: FetchShieldArgs['setMessage']): ShieldSaveResult {
    if (error.status === 403 || error.status === 404) {
        setLoadError({ status: error.status });
        refreshShieldAccess();
    }
    const text = errorBody(error)?.error || 'Failed to save.';
    setMessage({ type: 'error', text });
    return { ok: false, error: text };
}

/**
 * State + I/O for one organisation's Privacy Shield.
 *
 * Extracted verbatim from GuardrailsPanel's `orgshield` tab so the same editor
 * can be embedded in org settings and in the admin console without two copies
 * drifting apart. Behaviour is deliberately unchanged by the extraction. The
 * form fields live in useShieldFields, the mount-time reads in
 * useShieldEnvironment.
 *
 * ── The invariant this hook exists to protect ─────────────────────────────
 * It must NEVER guess which organisation it is editing. The panel used to fall
 * back to `orgs[0]` from /auth/organizations whenever no id was supplied — and
 * in embedded mode the org picker is hidden, so a super-admin opening org B's
 * settings page silently read, and on save WROTE, org A's shield. An explicit
 * id is the only way this code can know which tenant it is looking at.
 *
 * So there are exactly two legitimate modes:
 *   - `orgId` supplied      → follow it, never deviate, no picker.
 *   - `allowOrgPicker`      → the caller renders a VISIBLE picker, so defaulting
 *                             to the first org is something the admin can see
 *                             and change. Only then may we choose one.
 * Neither → render nothing and make no requests. Pinned by OrgShieldEditor.orgscope.test.jsx.
 */
function useOrgShield({ selectedOrgId, onSelect, env }: UseOrgShieldOptions) {
    const { confirm, confirmDialog } = useConfirm();
    const { t } = useTranslation();
    const { loadedDocRef, snapshotRef, snapshotVersion, bump } = useShieldBaseline();
    const [loadError, setLoadError] = useState<{ status: number } | null>(null);
    const { values, fields, applyFields, toggleToolPiiCat, setToolPiiCats } = useShieldFields();
    const { setCustomDataTypes, setCustomDataTests, setPiiAction } = fields;
    const [saving, setSaving] = useState(false);
    const [shieldLoading, setShieldLoading] = useState(!!selectedOrgId);
    const [message, setMessage] = useState<ShieldMessage | null>(null);
    // Provenance the server writes and this page only reads: who last saved
    // this policy and when. State rather than a read through `loadedDocRef`,
    // because a ref does not re-render and the line would go stale after a save.
    const [meta, setMeta] = useState<ShieldMeta>({ updatedAt: null, updatedBy: null });

    const categories = useMemo(() => piiCategoriesLocalized(t), [t]);

    // ── Dirty state ──────────────────────────────────────────────────────
    // Declared BEFORE the callbacks that read it: `selectOrg` guards on
    // `isDirty`. The payload as it stands right now is also the dirty
    // comparand, so "what changed" and "what we would send" can never diverge.
    const v = values;
    const currentPayload = useMemo(() => (
        loadedDocRef.current === null ? null : buildPayload(loadedDocRef.current, v)
    // Deps: snapshotVersion stands in for the two refs; the fields below are what `v` holds
    ), [v.enabled, v.euModeEnabled, v.webSearchGuard, v.disableSearchOnUpload, v.monitorIntegrations,
        v.applyToAutomations, v.dlpEnabled, v.dlpScope, v.dlpMode, v.dlpAlwaysReview, v.customDataTypes, v.customDataTests,
        v.piiAllowTerms, v.piiAllowPublicOrgs, v.toolPiiPolicy, v.piiCategories, v.piiConfidenceThreshold,
        v.piiAction, v.piiFailureMode, v.showRawPayload, v.scanKnowledgeBases, snapshotVersion]);

    // Memoised: the payload is a deep structure (every custom type and its
    // test sentences), and this ran a full deep compare on every render.
    const isDirty = useMemo(
        () => !!currentPayload && !!snapshotRef.current && !deepEqual(currentPayload, snapshotRef.current),
        // Deps: snapshotVersion stands in for the ref
        [currentPayload, snapshotVersion],
    );

    // The settings as last loaded or saved: what the evidence on screen was
    // produced under, where the draft may already say something else.
    // Deps: snapshotVersion stands in for the ref
    // buildPayload writes `toolPiiPolicy` from the typed fields, so that one key has a known shape.
    const saved = useMemo(() => snapshotRef.current as (Doc & { toolPiiPolicy?: Partial<ToolPiiPolicy> }) | null, [snapshotVersion]);

    // WHICH panes hold the pending edits — so the save bar can name them and
    // an admin who touched two panes can get back to both. Recomputed from the
    // payload, never from the form state, so it cannot disagree with `isDirty`.
    const dirtyStages = useMemo(
        () => (isDirty ? computeDirtyStages(currentPayload, snapshotRef.current) : []),
        [isDirty, currentPayload],
    );

    // Save is only meaningful when we hold a document we trust.
    const canSave = !!selectedOrgId && !loadError && !shieldLoading && currentPayload !== null;

    useBeforeUnloadWhileDirty(isDirty);

    /**
     * Throw away every pending edit and go back to the last known-good
     * document. Deliberately NOT confirmed: the button only exists while there
     * is something to discard, it is next to the Save it contrasts with, and
     * the save bar names exactly which panes it will revert. A confirm on top
     * of that is the dialog nobody reads.
     */
    const discard = useCallback(() => {
        const doc = loadedDocRef.current;
        if (!doc) return;
        applyFields(normaliseDoc(doc, new Set(categories.map(c => c.id))));
        setMessage(null);
    }, [applyFields, categories, loadedDocRef]);

    const isCurrent = useFetchShield(selectedOrgId, {
        categories, applyFields, t, bump, loadedDocRef, snapshotRef, setShieldLoading, setLoadError, setMeta, setMessage,
    });

    // Switching organisation reloads the form, discarding edits. It is the one
    // in-component navigation that can silently throw away work, so it is the
    // one place a confirm is honest rather than annoying.
    const selectOrg = useCallback(async (orgId: string) => {
        if (isDirty) {
            const ok = await confirm({ title: 'You have unsaved changes.', description: 'Switching organisation will discard them.', confirmLabel: 'Switch anyway', destructive: true });
            if (!ok) return;
        }
        if (isCurrent()) onSelect(orgId);
    }, [onSelect, isDirty, confirm, isCurrent]);

    /**
     * Make a saved document the new baseline.
     *
     * The server canonicalises the org's own types (trims, drops the unused
     * method blocks, stamps `updatedAt`, marks a broken pattern invalid).
     * Showing its version is what keeps the page from reading as dirty right
     * after a clean save, and what puts an `invalid` badge on the row that
     * earned it. Everything else keeps what the admin sees, so a clamp still
     * shows as a difference (see describeSaveResult).
     */
    const adoptSaved = useCallback((config: Doc | null | undefined, sentPayload: Doc) => {
        if (config) {
            loadedDocRef.current = config;
            setMeta({ updatedAt: (config.updatedAt as string) || null, updatedBy: (config.updatedBy as string) || null });
            const savedFields: ShieldFields = normaliseDoc(config, new Set(categories.map(c => c.id)));
            snapshotRef.current = buildPayload(config, savedFields);
            setCustomDataTypes(savedFields.customDataTypes);
            setCustomDataTests(savedFields.customDataTests);
        } else {
            snapshotRef.current = sentPayload;
        }
        bump();
        refreshShieldAccess();
    }, [categories, setCustomDataTypes, setCustomDataTests, bump, loadedDocRef, snapshotRef]);

    const save = useCallback(async (): Promise<ShieldSaveResult> => {
        if (!selectedOrgId) return { ok: false };
        if (!currentPayload) {
            // Belt-and-braces behind the disabled button: without a loaded
            // document a save would write constructor defaults over real config.
            const text = 'Cannot save: the current settings could not be loaded.';
            setMessage({ type: 'error', text });
            return { ok: false, error: text };
        }
        setSaving(true);
        setMessage(null);
        try {
            let res: Response;
            try {
                res = await apiRequest('PUT /api/org-privacy-shield/{orgId}', { params: { orgId: selectedOrgId }, // The document the server sent, edited in the form: its own shape, sent back whole.
                    body: currentPayload as ApiBody<'PUT /api/org-privacy-shield/{orgId}'> });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                return refuseSave(err, setLoadError, setMessage);
            }
            const data = await res.json().catch(() => ({}));

            // The save succeeded, so the server's row is the new baseline:
            // including any value it clamped or rejected.
            adoptSaved(data.config, currentPayload);
            const outcome = describeSaveResult(data, t);
            // A clamped field means the stored value differs from what was
            // submitted. Reflect the stored value rather than a bare "saved"
            // that hides the override.
            if (outcome.clampedAction) setPiiAction(outcome.clampedAction);
            setMessage(outcome.message as ShieldMessage);
            return outcome.result as ShieldSaveResult;
        } catch {
            setMessage({ type: 'error', text: 'Error saving.' });
            return { ok: false, error: 'Error saving.' };
        } finally {
            setSaving(false);
        }
    }, [selectedOrgId, currentPayload, adoptSaved, t, setPiiAction]);

    return {
        loading: env.loading, shieldLoading, saving, message, setMessage,
        loadError, isDirty, dirtyStages, canSave, saved,
        orgList: env.orgList, selectedOrgId, selectOrg,
        hasEuModelsConfigured: env.hasEuModelsConfigured, hasWebSearchEnabled: env.hasWebSearchEnabled,
        guardStatus: env.guardStatus, guardCheckedAt: env.guardCheckedAt, meta,
        categories,
        save, discard, isCurrent,
        toggleToolPiiCat, setToolPiiCats,
        confirm, confirmDialog,
        fields,
    };
}

export default useOrgShield;
