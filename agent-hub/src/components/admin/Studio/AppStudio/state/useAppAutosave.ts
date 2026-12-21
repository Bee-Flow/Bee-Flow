import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { studioAppsApi } from '../studioAppsApi';
import type { AppDefinition } from '../inspector/appDefinition';
import type { SaveAnswer, Saver } from '../collab/usePartSaving';
import { saveFailureKindOf, type SaveFailureKind } from '../editor/saveFailure';

/**
 * App Studio — draft autosave over studioAppsApi.saveDefinition.
 *
 * useAppAutosave({ appId, definition, version, enabled, onSaved, onConflict, onInvalid })
 *   → { flush, status, error, errorKind, markSaved, rebase, hasUnsaved }
 *
 * `error` is the detail the save path had (a server or browser message); `errorKind`
 * (editor/saveFailure.ts) is why it failed, which the header turns into a plain sentence.
 *
 * Behaviour:
 *   - 900ms debounce after `definition` changes; the initial mount and
 *     identical references never save (dirtiness is reference-based — the
 *     definition only changes through immutable ops).
 *   - ok        → onSaved(newVersion, { warnings, repairs }); the base
 *                 version for the NEXT save is tracked internally too, so
 *                 back-to-back saves don't race the caller's set_version.
 *   - conflict  → onConflict({ currentVersion, definition }) and STOP — no
 *                 auto-retry; the caller decides (load latest vs overwrite).
 *   - invalid   → status 'error' with the first validation message, plus
 *                 onInvalid({ errors, warnings }) with the FULL server reply —
 *                 the pill can only show one line, the rest is not noise.
 *   - flush()   → force any pending save immediately (unmount, Cmd+S, Close);
 *                 resolves to { ok, error? } — it never REJECTS, so a caller
 *                 that must not discard unsaved work (Close) has to read the
 *                 result instead of relying on the promise settling.
 *   - markSaved(definition, version) → adopt a server-confirmed state
 *                 (conflict "load latest", version restore, manual overwrite)
 *                 without triggering a save of it.
 *   - rebase(version) → make `version` the base of the NEXT save without marking
 *                 anything saved (conflict "overwrite": the draft stays dirty and
 *                 goes out through flush(), so a late edit joins the same loop).
 *   - hasUnsaved() → whether an edit is waiting for the debounce or out in a save
 *                 (a server rewrite of the definition is adopted only when not).
 *   - a beforeunload warning while dirty or saving.
 *
 * status: 'idle' | 'saving' | 'saved' | 'error' — 'saved' relaxes back to
 * 'idle' after a moment so the header pill can fade out. Autosave never
 * disables any editing UI.
 */

const DEBOUNCE_MS = 900;
const SAVED_RESET_MS = 1800;

// "Nothing left to persist" — the resolution of every save path that did not
// leave unsaved work behind (already saved, disabled, or a clean round-trip).
const OK: SaveOutcome = { ok: true };

interface SaveOutcome {
    ok: boolean;
    error?: string;
    /** Why the save did not land (editor/saveFailure.ts). */
    kind?: SaveFailureKind;
}

type SaveVersion = number | string | null | undefined;

interface UseAppAutosaveArgs {
    appId: string | undefined;
    definition: AppDefinition | null;
    version: SaveVersion;
    enabled?: boolean;
    /**
     * Save through this instead of the whole definition (collab/usePartSaving.ts: part by part).
     * Its answer may carry `adopt`, the definition with what the server rewrote, and
     * `partConflicts`, the parts someone else changed (the other parts were saved).
     */
    saver?: Saver | null;
    onSaved?: (version: number | string, notices: { warnings: unknown[]; repairs: unknown[]; held?: unknown[] }, adopt?: AppDefinition | null) => void;
    onConflict?: (payload: { currentVersion: number | string | null; definition: AppDefinition | null }) => void;
    onInvalid?: (payload: { errors: unknown[]; warnings: unknown[] }) => void;
    onPartConflict?: (answer: SaveAnswer) => void;
}

export default function useAppAutosave({ appId, definition, version, enabled = true, saver, onSaved, onConflict, onInvalid, onPartConflict }: UseAppAutosaveArgs) {
    const [status, setStatus] = useState('idle');
    const [error, setError] = useState<string | null>(null);
    const [errorKind, setErrorKind] = useState<SaveFailureKind | null>(null);

    // Refs so the stable flush/doSave callbacks never read stale props.
    const definitionRef = useRef(definition);
    definitionRef.current = definition;
    const appIdRef = useRef(appId);
    appIdRef.current = appId;
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    const onSavedRef = useRef(onSaved);
    onSavedRef.current = onSaved;
    const onConflictRef = useRef(onConflict);
    onConflictRef.current = onConflict;
    const onInvalidRef = useRef(onInvalid);
    onInvalidRef.current = onInvalid;
    const saverRef = useRef(saver);
    saverRef.current = saver;
    const onPartConflictRef = useRef(onPartConflict);
    onPartConflictRef.current = onPartConflict;

    const baseVersionRef = useRef(version);
    useEffect(() => { baseVersionRef.current = version; }, [version]);

    const lastSavedRef = useRef<AppDefinition | null | undefined>(definition); // initial definition counts as saved
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const inFlightRef = useRef(false);
    const queuedRef = useRef(false);
    // The promise of the currently-running save loop, so flush() (and any
    // doSave call that lands while a save is in flight) can AWAIT the whole
    // chain — including a re-save triggered by edits that arrived mid-flight.
    const inFlightPromiseRef = useRef<Promise<SaveOutcome> | null>(null);
    const aliveRef = useRef(true);
    useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; };
    }, []);

    // setState guarded against the fire-and-forget save on unmount.
    const setSafe = useCallback((nextStatus: SetStateAction<string>, nextError: string | null = null, nextKind: SaveFailureKind | null = null) => {
        if (!aliveRef.current) return;
        setStatus(nextStatus);
        setError(nextError);
        setErrorKind(nextKind);
        clearTimeout(savedTimerRef.current ?? undefined);
        if (nextStatus === 'saved') {
            savedTimerRef.current = setTimeout(() => {
                if (aliveRef.current) setStatus((s) => (s === 'saved' ? 'idle' : s));
            }, SAVED_RESET_MS);
        }
    }, []);

    const doSave = useCallback(() => {
        // Already saving: mark that another save is wanted and hand back the
        // running loop's promise so awaiters wait for the LATEST definition to
        // land (the loop re-saves before it resolves — see below).
        if (inFlightRef.current) {
            queuedRef.current = true;
            return inFlightPromiseRef.current || Promise.resolve(OK);
        }
        if (!enabledRef.current || !appIdRef.current) return Promise.resolve(OK);
        const def0 = definitionRef.current;
        if (!def0 || def0 === lastSavedRef.current) return Promise.resolve(OK);

        inFlightRef.current = true;
        const promise = (async () => {
            let outcome: SaveOutcome = OK;
            try {
                // Loop until the live definition matches what we last persisted:
                // an edit made while a save was in flight sets queuedRef, and we
                // save it in the next turn instead of dropping it.
                do {
                    queuedRef.current = false;
                    const def = definitionRef.current;
                    if (!enabledRef.current || !def || def === lastSavedRef.current) break;
                    setSafe('saving');
                    const res: SaveAnswer = saverRef.current
                        ? await saverRef.current(def, () => definitionRef.current)
                        : await studioAppsApi.saveDefinition(appIdRef.current, def, baseVersionRef.current);
                    if (res.ok) {
                        // What the server rewrote is the saved state, unless an edit came in meanwhile.
                        const adopt = res.adopt ?? null;
                        lastSavedRef.current = adopt && definitionRef.current === def ? adopt : def;
                        baseVersionRef.current = res.version;
                        setSafe('saved');
                        const notices = { warnings: res.warnings || [], repairs: res.repairs || [], ...(res.held?.length ? { held: res.held } : {}) };
                        if (adopt) onSavedRef.current?.(res.version ?? 0, notices, adopt);
                        else onSavedRef.current?.(res.version ?? 0, notices);
                    } else if (res.partConflicts) {
                        outcome = { ok: false, error: res.error || 'Someone else changed a part of this app.', kind: 'part_conflict' };
                        setSafe('error', outcome.error, outcome.kind);
                        onPartConflictRef.current?.(res);
                        break; // The other parts were saved; the person decides per part.
                    } else if (res.conflict) {
                        outcome = { ok: false, error: 'This app was changed somewhere else.', kind: 'conflict' };
                        setSafe('error', outcome.error, outcome.kind);
                        onConflictRef.current?.({ currentVersion: res.currentVersion ?? null, definition: res.definition ?? null });
                        break; // STOP — the caller decides (load latest vs overwrite).
                    } else if (res.invalid) {
                        const errors = Array.isArray(res.errors) ? res.errors : [];
                        const first = errors.length ? errors[0] : null;
                        outcome = { ok: false, error: (typeof first === 'string' ? first : (first as { message?: string } | null)?.message) || 'The app definition is invalid.', kind: 'invalid' };
                        setSafe('error', outcome.error, outcome.kind);
                        onInvalidRef.current?.({ errors, warnings: res.warnings || [] });
                        break;
                    } else if (res.lostAccess) {
                        // This person no longer builds the app: trying again cannot help (the editor says so).
                        outcome = { ok: false, error: res.error || 'You no longer build this app.', kind: 'lost_access' };
                        setSafe('error', outcome.error, outcome.kind);
                        break;
                    } else if (res.managed) {
                        // A Solution stage took the app over (409 managed_part): say
                        // that, not a generic failure. Retrying cannot help.
                        outcome = { ok: false, error: res.error || res.managed.message || 'This app is managed by a Solution stage.', kind: 'managed' };
                        setSafe('error', outcome.error, outcome.kind);
                        break;
                    } else {
                        outcome = { ok: false, error: res.error || 'Saving failed.', kind: 'refused' };
                        setSafe('error', outcome.error, outcome.kind);
                        break;
                    }
                } while (queuedRef.current && definitionRef.current !== lastSavedRef.current);
            } catch (err) {
                outcome = { ok: false, error: (err as Error)?.message || 'Saving failed.', kind: saveFailureKindOf(err) };
                setSafe('error', outcome.error, outcome.kind);
            } finally {
                inFlightRef.current = false;
                inFlightPromiseRef.current = null;
            }
            return outcome;
        })();
        inFlightPromiseRef.current = promise;
        return promise;
    }, [setSafe]);

    // Debounced save on definition changes (skips mount + identical refs).
    useEffect(() => {
        if (!enabled || !definition || definition === lastSavedRef.current) return undefined;
        clearTimeout(timerRef.current ?? undefined);
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            doSave();
        }, DEBOUNCE_MS);
        return () => clearTimeout(timerRef.current ?? undefined);
    }, [definition, enabled, doSave]);

    const flush = useCallback(() => {
        if (timerRef.current) {
            clearTimeout(timerRef.current ?? undefined);
            timerRef.current = null;
        }
        // Destructive follow-up actions compare against this exact revision,
        // including a second edit saved while the original request was in flight.
        return doSave().then(outcome => outcome.ok ? { ...outcome, version: baseVersionRef.current } : outcome);
    }, [doSave]);

    /** Adopt a server-confirmed definition/version without re-saving it. */
    const markSaved = useCallback((def: AppDefinition | null | undefined, ver: SaveVersion) => {
        lastSavedRef.current = def;
        if (ver !== undefined) baseVersionRef.current = ver;
        if (timerRef.current) {
            clearTimeout(timerRef.current ?? undefined);
            timerRef.current = null;
        }
        setSafe('idle');
    }, [setSafe]);

    const rebase = useCallback((ver: SaveVersion) => { baseVersionRef.current = ver; }, []);

    /** Whether an edit is not saved yet: waiting for the debounce, or out in a save. */
    const hasUnsaved = useCallback(() => definitionRef.current !== lastSavedRef.current
        || inFlightRef.current || timerRef.current != null, []);

    // Flush any pending edit on unmount (fire-and-forget).
    const flushRef = useRef(flush);
    flushRef.current = flush;
    useEffect(() => () => {
        clearTimeout(savedTimerRef.current ?? undefined);
        flushRef.current?.();
    }, []);

    // Warn before closing the tab while dirty.
    useEffect(() => {
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            if (!enabledRef.current || !hasUnsaved()) return;
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [hasUnsaved]);

    return { flush, status, error, errorKind, markSaved, rebase, hasUnsaved };
}
