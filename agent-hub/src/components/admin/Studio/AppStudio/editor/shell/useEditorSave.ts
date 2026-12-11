/**
 * The editor's autosave and its conflicts: useAppAutosave debounces saves of
 * the draft; a conflict surfaces as a dialog in the header (load latest vs
 * overwrite — never auto-retried).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import type { AppDefinition } from '../../inspector/appDefinition';
import type { AppEditorAction } from '../../state/appEditorState';
import useAppAutosaveJs from '../../state/useAppAutosave';
import { usePartSaving } from '../../collab/usePartSaving';
import type { SaveAnswer, Saver } from '../../collab/usePartSaving';
import type { BuildPerson, BuildRole, HeldPart } from '../../collab/collabApi';
import { heldSentence, partText } from '../../collab/partText';
import { flushFailureText, saveFailureKindOf, type SaveFailureKind } from '../saveFailure';

/** The server's newer definition, when a save lost the race. */
export interface SaveConflict {
    currentVersion: number | string | null;
    definition: AppDefinition | null;
}

/** What the server said about the LAST save: warnings/repairs, or a 422's errors. */
export type SaveNotices = Record<string, unknown> | null;

export type FlushFn = () => Promise<{ ok?: boolean; error?: string; kind?: SaveFailureKind } | null | undefined | void>;
export type MarkSavedFn = (definition: AppDefinition | null | undefined, version: unknown) => void;

// useAppAutosave.js defaults `enabled` to true and returns untyped state.
const useAppAutosave = useAppAutosaveJs as unknown as (options: {
    appId: string | undefined;
    definition: AppDefinition | null;
    version: unknown;
    enabled: boolean;
    saver: Saver | null;
    onSaved: (version: number | string, notices: SaveNotices, adopt?: AppDefinition | null) => void;
    onConflict: (payload: SaveConflict) => void;
    onInvalid: (payload: SaveNotices) => void;
    onPartConflict: (answer: SaveAnswer) => void;
}) => { flush: FlushFn; status: string; error: string | null; errorKind: SaveFailureKind | null; markSaved: MarkSavedFn; rebase: (version: unknown) => void; hasUnsaved: () => boolean };

/** Adopt a definition the server rewrote; false when this tab has unsaved edits (and so kept its own). */
export type AdoptServerDefinitionFn = (definition: AppDefinition, version: number | string) => boolean;

interface EditorSaveInputs {
    appId: string | undefined;
    definition: AppDefinition | null;
    version: unknown;
    /** Paused during an AI turn and during a drag (see the shell). */
    enabled: boolean;
    dispatch: Dispatch<AppEditorAction>;
    resetHistory: () => void;
    t: TranslateFn;
    /** 'builder' when the editor was opened from the draft as one of the app's builders. */
    buildRole?: BuildRole;
}

/** A change the owner has to confirm: say what waits and why, in the person's language. */
function sayHeld(held: unknown, t: TranslateFn, definition: AppDefinition | null): void {
    if (!Array.isArray(held)) return;
    for (const h of held as HeldPart[]) toast.info(heldSentence(t, h, definition));
}

type Replaced = Array<{ part: string; by: string | null }>;

/** Screens this tab saved that someone saved again since: say who, and which. */
function sayReplaced(replaced: Replaced, people: BuildPerson[], t: TranslateFn, definition: AppDefinition | null): void {
    for (const r of replaced) {
        const who = people.find((p) => p.userId === r.by);
        toast.info(t('studio_builders.replaced_toast', '{name} saved {part} after you. It now shows their changes.', {
            name: who?.name || who?.email || t('studio_builders.someone', 'someone else'),
            part: partText(r.part, definition, [], t),
        }));
    }
}

export function useEditorSave({ appId, definition, version, enabled, dispatch, resetHistory, t, buildRole = 'owner' }: EditorSaveInputs) {
    const [conflict, setConflict] = useState<SaveConflict | null>(null);
    // What the server said about the LAST save: { warnings, repairs } on a
    // clean save, { errors, warnings } on a 422. The header renders it on the
    // save pill — the server writes these in plain English and dropping them
    // left the user with a bare status and no idea what was touched.
    const [saveNotices, setSaveNotices] = useState<SaveNotices>(null);
    const conflictRaisedRef = useRef(false);
    // The draft as it is now, to name the screen or action a held change is about.
    const definitionRef = useRef(definition);
    useEffect(() => { definitionRef.current = definition; }, [definition]);
    // With builders on the app the draft is saved screen by screen (collab/usePartSaving.ts).
    // A screen this tab saved that someone saved again since: this tab shows theirs now, and says so.
    const onReplaced = useCallback((replaced: Replaced, people: BuildPerson[]) => sayReplaced(replaced, people, t, definitionRef.current), [t]);
    const parts = usePartSaving({ appId, role: buildRole, definition, dispatch, onReplaced });
    const { flush, status: saveStatus, error: saveError, errorKind: saveErrorKind, markSaved: markSavedWhole, rebase, hasUnsaved } = useAppAutosave({
        appId,
        definition,
        version,
        // Someone no longer building the app saves nothing more: the editor says so instead.
        enabled: enabled && !parts.lostAccess,
        saver: parts.saver,
        onSaved: useCallback((v: number | string, notices: SaveNotices, adopt?: AppDefinition | null) => {
            dispatch(adopt ? { type: 'set_definition', definition: adopt, version: v } : { type: 'set_version', version: v });
            const { held, ...rest } = notices ?? {};
            sayHeld(held, t, adopt ?? definitionRef.current);
            setSaveNotices(notices ? rest : null);
        }, [dispatch, t]),
        onConflict: useCallback((payload: SaveConflict) => { conflictRaisedRef.current = true; setConflict(payload); }, []),
        onInvalid: useCallback((payload: SaveNotices) => setSaveNotices(payload), []),
        onPartConflict: useCallback((answer: SaveAnswer) => {
            if (answer.adopt) dispatch({ type: 'set_definition', definition: answer.adopt });
            sayHeld(answer.held, t, answer.adopt ?? definitionRef.current);
        }, [dispatch, t]),
    });
    // A definition set from elsewhere (a restore, an AI turn): the screen-by-screen save starts again from it.
    const { reseed } = parts;
    const markSaved = useCallback<MarkSavedFn>((def, ver) => {
        markSavedWhole(def, ver);
        reseed(def);
    }, [markSavedWhole, reseed]);

    /** Settle one part someone else changed: theirs at once, or mine saved on top of theirs. */
    const onPartConflictResolve = useCallback((part: string, keep: 'theirs' | 'mine') => {
        if (parts.resolveConflict(part, keep)) void flush();
    }, [parts, flush]);

    /**
     * Adopt a server-confirmed definition AND clear undo history. Only for a
     * hard reset point — a version RESTORE (the header's version history) or an
     * initial load — where the prior in-memory edits are genuinely gone.
     */
    const onServerDefinition = useCallback((def: AppDefinition | null | undefined, ver: unknown) => {
        dispatch({ type: 'set_definition', definition: def as AppDefinition | null, version: ver as number | string | null });
        resetHistory();
        markSaved(def, ver);
    }, [dispatch, resetHistory, markSaved]);

    /**
     * Adopt a server definition WITHOUT clearing undo history — the conflict
     * dialog's "Load latest" promises the user's unsaved changes stay in this
     * tab's undo history, so an undo-after-load must still work. Snapshots are
     * version-independent; autosave re-saves the undone state as a new version.
     */
    const onConflictLoadLatest = useCallback(() => {
        if (!conflict) return;
        dispatch({ type: 'set_definition', definition: conflict.definition, version: conflict.currentVersion });
        markSaved(conflict.definition, conflict.currentVersion);
        setConflict(null);
    }, [conflict, dispatch, markSaved]);

    /**
     * Adopt a definition the server rewrote while saving another part of the app (a data model
     * save whose change the definition refers to), as the new saved state, history kept like
     * "Load latest". Only when this tab has nothing unsaved: an edit still waiting would be lost,
     * so it stays, and its save meets the newer version and opens the conflict dialog instead.
     */
    const adoptServerDefinition = useCallback<AdoptServerDefinitionFn>((def, ver) => {
        if (hasUnsaved()) return false;
        dispatch({ type: 'set_definition', definition: def, version: ver });
        markSaved(def, ver);
        return true;
    }, [dispatch, hasUnsaved, markSaved]);

    const overwriteInFlightRef = useRef(false);
    // The overwrite goes through the autosave loop itself: one writer, one base
    // version. A direct API call left the loop on the stale base, so an edit made
    // during the round-trip fired a second save that conflicted and reopened the
    // dialog.
    const onConflictOverwrite = useCallback(async () => {
        if (!conflict || overwriteInFlightRef.current) return; // ignore double-clicks
        overwriteInFlightRef.current = true;
        conflictRaisedRef.current = false;
        setConflict(null);
        try {
            rebase(conflict.currentVersion);
            const res = await flush();
            // A new conflict reopens the dialog by itself; every other refusal
            // (invalid, managed by a Solution stage, a failed request) needs a word.
            if (res && res.ok === false && !conflictRaisedRef.current) {
                toast.error(flushFailureText(res, t));
            }
        } catch (err) {
            toast.error(flushFailureText({ kind: saveFailureKindOf(err) }, t));
        } finally {
            overwriteInFlightRef.current = false;
        }
    }, [conflict, flush, rebase, t]);

    return {
        flush, saveStatus, saveError, saveErrorKind, markSaved, saveNotices, conflict, setConflict,
        onServerDefinition, onConflictLoadLatest, onConflictOverwrite, adoptServerDefinition,
        partConflicts: parts.conflicts, onPartConflictResolve, onPartConflictDismiss: parts.dismissConflicts,
        builders: parts.people, savesByPart: parts.active,
        /** This person no longer builds the app (taken off its builders while the editor was open). */
        lostAccess: parts.lostAccess || saveErrorKind === 'lost_access',
    };
}
