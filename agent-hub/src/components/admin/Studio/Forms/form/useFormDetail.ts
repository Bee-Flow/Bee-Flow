import { useCallback, useEffect, useRef, useState } from 'react';
import { cleanForm, compareQuestions, hasEdits, questionsOf, refreshForm, resolveQuestions } from './formDraftState';
import { deepEqual } from '@/utils/deepEqual';
import useAutomationApi from '@/hooks/useAutomationApi';
import { managedOf, managedRefusalOf } from '@/components/shared/managedPart';
import type { ManagedBannerInfo } from '@/components/shared/managedPart';
import type { FormTestLink } from '@/api/formTestLink';

/** The trigger's form definition the Questions tab edits, as the builder stores it. */
export type FormDraft = Record<string, unknown>;

/** What the answers table of a form reports (`detail.answers`). */
export interface FormAnswers {
    datatableId?: string | null;
    collecting?: boolean;
    grade?: string | null;
    error?: { message?: string } | null;
    lastWriteError?: { message?: string; code?: string } | null;
}

/** One form, as `GET /api/automation/forms/:automationId` returns it. */
export interface FormDetail {
    automationId: string;
    triggerStepId?: string | null;
    id?: string;
    title?: string;
    isActive?: boolean;
    mine?: boolean;
    canManage?: boolean;
    audience?: unknown;
    pages?: { stepId?: string; label?: string }[];
    answers?: FormAnswers | null;
    questions?: { collect?: boolean } | null;
    /** Present only for someone who may edit the automation (mayEdit). */
    definition?: { trigger?: { form?: FormDraft } & Record<string, unknown> } & Record<string, unknown>;
    live?: boolean;
    isDraft?: boolean;
    /** Editor-only (studio F11): saved changes visitors do not get yet, and the versions Publish checks. */
    draftRevision?: string;
    pendingChanges?: number;
    liveVersion?: number | null;
    version?: number | null;
    /** Editor-only: the working test link, or null (Studio → Forms → Share). */
    testLink?: FormTestLink | null;
}

/**
 * One form, loaded from GET /api/automation/forms/:automationId, with a
 * DRAFT of its trigger form the Questions tab edits and saves back through
 * the ordinary PUT /api/automation/:id (the whole definition — one
 * validation pipeline, one version history, and the answers table follows on
 * that same save).
 *
 * `definition` is sent only to anyone who may edit the automation (mayEdit); `dirty` compares the draft
 * with the saved trigger form by value.
 *
 * A form is an automation, so a Solution stage can manage it. `managed` is what the
 * GET said about it (managedPart.managedOf) or, for a tab opened before the
 * stage took the automation over, what the refused save said (409 managed_part,
 * which `save` maps instead of leaving it as a bare failure): the host mounts
 * the ManagedPartBanner from it and stops offering Save. `refusal` is the
 * banner info of that 409 (`reason: 'managed'`).
 */
function useFormSnapshot(automationId: string | null | undefined) {
    const api = useAutomationApi();
    const [state, setState] = useState(() => cleanForm(null));
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const sequence = useRef(0);
    const reload = useCallback(async ({ keepDraft = false }: { keepDraft?: boolean } = {}) => {
        if (!automationId) return null;
        const request = ++sequence.current;
        setLoading(true);
        setError(null);
        try {
            const body = await api.getForm(automationId) as { form?: FormDetail | null } | null;
            const form = body?.form ?? null;
            if (!form || form.automationId !== automationId) throw new Error('Form unavailable');
            if (sequence.current === request) setState(s => refreshForm(s, form, keepDraft));
            return form;
        } catch (e) {
            if (sequence.current === request) {
                setError(e as Error);
                if ([401, 403, 404].includes((e as { status?: number })?.status ?? 0)) setState(cleanForm(null));
            }
            return null;
        } finally {
            if (sequence.current === request) setLoading(false);
        }
    }, [api, automationId]);

    const invalidate = useCallback(() => { sequence.current++; }, []);
    useEffect(() => {
        setState(cleanForm(null));
        void reload();
        return invalidate;
    }, [reload, invalidate]);
    return { api, state, setState, loading, error, reload, sequence };
}

interface SaveResult {
    automation?: Pick<FormDetail, 'definition' | 'draftRevision' | 'version' | 'liveVersion' | 'pendingChanges'>;
}

function isStaleOrRestricted(e: unknown) {
    const failure = e as { code?: string; status?: number };
    return failure?.code === 'automation_changed' || [401, 403, 404].includes(failure?.status ?? 0);
}

export default function useFormDetail(automationId: string | null | undefined) {
    const { api, state, setState, loading, error, reload, sequence } = useFormSnapshot(automationId);
    const { detail, draft } = state;
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<unknown>(null);
    const [refusal, setRefusal] = useState<ManagedBannerInfo | null>(null);
    const inFlight = useRef(false);
    const dirty = hasEdits(state);
    const setDraft = useCallback((next: FormDraft | null) => setState(s => ({ ...s, draft: next })), [setState]);

    const handleSaveFailure = useCallback(async (e: unknown) => {
        const info = managedRefusalOf(e);
        if (info) setRefusal(info);
        setSaveError(e);
        if (isStaleOrRestricted(e)) await reload({ keepDraft: true });
    }, [reload]);

    const save = useCallback(async (patch: FormDraft | null = null) => {
        if (!detail?.definition || detail.automationId !== automationId || state.latest || inFlight.current) {
            throw new Error('Form unavailable for editing');
        }
        const nextForm = patch ? { ...questionsOf(detail), ...patch } : draft;
        const definition = { ...detail.definition, trigger: { ...detail.definition.trigger, form: nextForm } };
        const ticket = ++sequence.current;
        inFlight.current = true;
        setSaving(true);
        setSaveError(null);
        try {
            const body = await api.updateAutomation(detail.automationId, {
                definition, expectedRevision: detail.draftRevision,
            }) as SaveResult;
            if (ticket !== sequence.current) return body;
            const saved = body?.automation;
            if (saved?.definition) {
                // Advance the base before re-reading link and publication facts.
                // Preserve edits typed while the write was still in flight.
                setState(s => {
                    const fresh = cleanForm({ ...detail, ...saved });
                    return deepEqual(s.draft, draft) ? fresh : { ...fresh, draft: s.draft };
                });
            }
            await reload({ keepDraft: true });
            return body;
        } catch (e) {
            if (ticket === sequence.current) await handleSaveFailure(e);
            throw e;
        } finally {
            inFlight.current = false;
            setSaving(false);
        }
    }, [api, automationId, detail, draft, state.latest, reload, sequence, setState, handleSaveFailure]);

    const discard = useCallback(() => {
        setState(s => cleanForm(s.latest ?? s.detail));
        setSaveError(null);
    }, [setState]);
    const resolve = useCallback((keep: boolean) => {
        setState(s => resolveQuestions(s, keep));
        setSaveError(null);
    }, [setState]);
    const managed = managedOf(detail) ?? refusal?.managed ?? null;
    const readOnly = !!managed || refusal != null || !detail?.definition;
    const conflict = compareQuestions(state);
    return { detail, loading, error, reload, draft, setDraft, dirty, save, discard, saving, saveError, managed, refusal, readOnly, conflict, resolve };
}
