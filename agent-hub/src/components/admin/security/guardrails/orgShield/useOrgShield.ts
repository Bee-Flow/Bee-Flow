import { collectionsFor } from './safeguardFields';
import { useState, useEffect, useEffectEvent, useCallback, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { refreshShieldAccess, useOrgShieldPolicyQuery } from '@/api/queries/orgShieldPolicy';
import { describeClampsOnLoad } from './orgShieldClamps';
import { dirtyStages as computeDirtyStages } from './orgShieldDirty';
import { dirtyChips } from './orgShieldStrip';
import { buildPayload, buildShieldEdit, capabilitiesOf, normaliseDoc } from './orgShieldDoc';
import type { ShieldDoc as Doc, ToolPiiPolicy } from './orgShieldDoc';
import type { ShieldEnvironment } from './useShieldEnvironment';
import useShieldFields, { type ShieldFieldsState } from './useShieldFields';
import { piiCategoriesLocalized } from '@/config/piiCategories';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { deepEqual } from '@/utils/deepEqual';
import useConfirm from '@/components/shared/useConfirm';
import { RefusedError } from '@/api/mutate';
import { describeSaveFailure, describeShieldSave, writeShieldPolicy, type ShieldMessage, type ShieldSaveResult } from './orgShieldSave';

/** Who last saved this policy and when (server-written provenance). */
type ShieldMeta = { updatedAt: string | null; updatedBy: string | null };

interface UseOrgShieldOptions {
    selectedOrgId: string;
    onSelect: (orgId: string) => void;
    env: ShieldEnvironment;
}

/**
 * Keep the server document intact. A revisioned save sends the revision
 * and edited fields. Legacy servers need the full document, including
 * fields unknown to this editor. A null baseline prevents saving.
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
    const { data, error, isPending, refetch } = useOrgShieldPolicyQuery(orgId);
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
    return { isCurrent: useCallback(() => mounted.current, []), refetch };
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
    const { values: v, fields, applyFields, toggleToolPiiCat, setToolPiiCats } = useShieldFields();
    const [conflict, setConflict] = useState(false);
    const [saving, setSaving] = useState(false);
    const [reloading, setReloading] = useState(false);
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
    const currentPayload = useMemo(() => (
        loadedDocRef.current === null ? null : buildPayload(loadedDocRef.current, v)
    // Deps: snapshotVersion stands in for the two refs; the fields below are what `v` holds
    ), [v.enabled, v.euModeEnabled, v.webSearchGuard, v.disableSearchOnUpload, v.monitorIntegrations,
        v.applyToAutomations, v.dlpEnabled, v.dlpScope, v.dlpMode, v.dlpAlwaysReview, v.customDataTypes, v.customDataTests,
        v.piiAllowTerms, v.piiAllowPublicOrgs, v.toolPiiPolicy, v.piiCategories, v.piiConfidenceThreshold,
        v.piiAction, v.safeguards, v.showRawPayload, v.scanKnowledgeBases, snapshotVersion]);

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
    const canSave = !!selectedOrgId && !loadError && !conflict && !shieldLoading && currentPayload !== null;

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

    const { isCurrent, refetch } = useFetchShield(selectedOrgId, {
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

    function adopt(doc: Doc) {
        applyLoadedPolicy(doc, {
            categories, applyFields, t, bump, loadedDocRef, snapshotRef, setShieldLoading, setLoadError, setMeta, setMessage,
        });
        setLoadError(null);
        setConflict(false);
        bump();
    }

    async function reload() {
        const previous = snapshotRef.current;
        setReloading(true);
        try {
            const result = await refetch();
            if (!isCurrent()) return;
            if (result.isSuccess && result.data) {
                adopt(result.data);
                if (conflict) {
                    const differences = refreshedChoices(previous, snapshotRef.current, t);
                    setMessage(notice => ({ ...notice, type: 'warning', text: [notice?.text, differences].filter(Boolean).join(' ') }));
                }
            } else setLoadError({ status: result.error instanceof RefusedError ? result.error.status : 0 });
        } finally {
            setReloading(false);
        }
    }

    async function save(discardDraft = false): Promise<ShieldSaveResult> {
        const previous = loadedDocRef.current;
        const snapshot = snapshotRef.current;
        if (!canSave || !previous || !snapshot || !currentPayload || saving) return { ok: false };
        setSaving(true);
        setMessage(null);
        try {
            const payload = buildShieldEdit(previous, snapshot, currentPayload, discardDraft);
            const data = await writeShieldPolicy(selectedOrgId, payload);
            if (!isCurrent()) return { ok: false };
            const accepted = describeShieldSave(data, { previous, payload, discardDraft }, t);
            if (!accepted) {
                setConflict(true);
                return { ok: false, conflict: true };
            }
            adopt(accepted.policy);
            setMessage(accepted.message);
            return accepted.result;
        } catch (error) {
            const failure = describeSaveFailure(error, t);
            if (failure.result.conflict) setConflict(true);
            if (failure.accessError) {
                setLoadError(failure.accessError);
                refreshShieldAccess(selectedOrgId);
            }
            setMessage(failure.message ?? null);
            return failure.result;
        } finally {
            setSaving(false);
        }
    }

    return {
        loading: env.loading, shieldLoading, saving, message, setMessage,
        loadError, isDirty, dirtyStages, canSave, saved,
        orgList: env.orgList, selectedOrgId, selectOrg,
        hasEuModelsConfigured: env.hasEuModelsConfigured, hasWebSearchEnabled: env.hasWebSearchEnabled,
        guardStatus: env.guardStatus, guardCheckedAt: env.guardCheckedAt, meta,
        categories,
        save, discard, isCurrent, reload, reloading, conflict,
        capabilities: capabilitiesOf(loadedDocRef.current),
        patternCollections: collectionsFor(loadedDocRef.current, v.safeguards.collectionIds),
        versioned: typeof loadedDocRef.current?.revision === 'string',
        hasDraft: loadedDocRef.current?.hasDraft === true,
        draftFields: Array.isArray(loadedDocRef.current?.draftFields)
            ? loadedDocRef.current.draftFields.filter((field): field is string => typeof field === 'string') : [],

        toggleToolPiiCat, setToolPiiCats,
        confirm, confirmDialog,
        fields,
    };
}

/** Compare only authorised controls, without echoing terms, examples or rules into a banner. */
function refreshedChoices(previous: Doc | null, current: Doc | null, t: TranslateFn) {
    const parts = [t('privacy_compliance.version_loaded', 'The latest settings are shown. Your changes were not saved.')];
    if (!previous || !current) return parts[0];
    const label = (value: unknown) => value ? t('common.on', 'On') : t('common.off', 'Off');
    const changed = (field: string, name: string) => {
        if (previous[field] === current[field]) return;
        parts.push(t('privacy_compliance.revised_choice', '{name} changed from {before} to {after}', {
            name, before: label(previous[field]), after: label(current[field]),
        }));
    };
    changed('enabled', t('shield_management.organisation_protection', 'Organisation protection'));
    changed('monitorIntegrations', t('shield_management.scan_apps', 'Scan connected apps'));
    const other = { ...previous, enabled: current.enabled, monitorIntegrations: current.monitorIntegrations };
    const areas = dirtyChips(computeDirtyStages(current, other), t).map(chip => chip.label);
    if (areas.length) parts.push(t('privacy_compliance.changes_in', 'Updated sections · {names}', { names: areas.join(', ') }));
    return parts.join(' ');
}

export default useOrgShield;
