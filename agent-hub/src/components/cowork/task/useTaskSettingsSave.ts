/**
 * Saving one row of a task's Settings (./CoworkTaskSettings.tsx), in the order the server needs it: the task itself
 * (that row's own fields: PUT /api/cowork/:id), then for When a start on an event (PUT /api/cowork/:id/start, which
 * makes a webhook's address), then what the save does to the steps (./coworkTaskSettingsModel.ts saveEffect): fixed
 * steps are taken off for the AI or an agent, or, for a change that needs them made again ("Save and test"), the
 * caller's plan maker makes and tests them. What comes back is a webhook's address, shown once.
 *
 * `useSettingRow` is what a row's form holds: its draft, its submit, and what its save bar says.
 */
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { canSave, changeOf, rowChanged, saveEffect, startChoiceOf, type DraftRowId, type SaveEffect, type TaskDraft } from './coworkTaskSettingsModel';
import { keep, readKept } from './taskStore';
import { useCoworkItemActions } from '@/api/coworkTask';
import { useCoworkStart, type HookAddress } from '@/api/coworkStart';
import { useCoworkPlanActions } from '@/api/queries/coworkPlan';

function useTaskSettingsSave(itemId: string, initial: TaskDraft, onRebuild: () => void) {
    const { change } = useCoworkItemActions(itemId);
    const { choose } = useCoworkStart(itemId, false);
    const { remove } = useCoworkPlanActions(itemId);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<unknown>(null);

    const save = async (row: DraftRowId, draft: TaskDraft): Promise<{ ok: boolean; address: HookAddress | null }> => {
        setSaving(true);
        setError(null);
        try {
            const body = changeOf(row, draft);
            if (body) await change.mutateAsync(body);
            const start = row === 'when' ? startChoiceOf(draft, initial) : null;
            const answer = start ? await choose.mutateAsync(start) : null;
            const effect = saveEffect(draft, initial);
            if (effect === 'drops_steps') await remove.mutateAsync();
            if (effect === 'rebuild') onRebuild();
            return { ok: true, address: answer?.address ?? null };
        } catch (e) {
            setError(e);
            return { ok: false, address: null };
        } finally {
            setSaving(false);
        }
    };
    return { save, saving, error };
}

export interface SettingRowForm {
    itemId: string;
    /** The task as it is: what the row's draft starts from, and what a save is compared with. */
    initial: TaskDraft;
    /** Make the steps again from the sentence and test them once. */
    onRebuild: () => void;
    /** The row closes without a save (Cancel, or Done after a webhook's address was shown). */
    onDone: () => void;
    /** The row was saved: it closes, and says so. Without it, a save closes the row like onDone. */
    onSaved?: () => void;
    /** Something is on the go (a run, a test): nothing is saved now. */
    locked: boolean;
}

/** What the save bar of a row says (./taskRows.tsx SaveBar). */
export interface SaveState {
    /** What this save does to the steps: `rebuild` is "Save and test". */
    effect: SaveEffect;
    /** Something changed, and what the row needs is filled in. */
    ready: boolean;
    saving: boolean;
    locked: boolean;
    error: unknown;
    /** What is being edited here was changed elsewhere in the meantime. */
    changedMeanwhile: boolean;
    /** Forget what was edited (Cancel). */
    forget: () => void;
}

/** Where an edited row is kept until it is saved (./taskStore.ts). */
export const draftPart = (row: DraftRowId): string => `set:${row}`;

/** The fields that were edited, with what they said when that began. */
interface Edited { fields: Partial<TaskDraft>; from: Partial<TaskDraft> }
const NOTHING: Edited = { fields: {}, from: {} };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const fieldsOf = (edited: Edited) => Object.keys(edited.fields) as Array<keyof TaskDraft>;

/** What was edited, over the row as it is now; kept for the visit, so another tab, a reload or Back loses nothing. */
function useEdited(itemId: string, row: DraftRowId, initial: TaskDraft) {
    const part = draftPart(row);
    const [edited, setEdited] = useState<Edited>(() => readKept<Edited>(itemId, part) ?? NOTHING);
    const none = fieldsOf(edited).every((field) => same(edited.fields[field], initial[field]));
    useEffect(() => keep(itemId, part, none ? null : edited), [itemId, part, edited, none]);
    const set = (patch: Partial<TaskDraft>) => setEdited(({ fields, from }) => {
        const before = Object.fromEntries((Object.keys(patch) as Array<keyof TaskDraft>).map((field) => [field, initial[field]]));
        return { fields: { ...fields, ...patch }, from: { ...before, ...from } };
    });
    const changedMeanwhile = fieldsOf(edited).some((field) => !same(edited.from[field], initial[field]) && !same(edited.fields[field], initial[field]));
    // The row closes as it is forgotten, and takes its effects with it: what was kept is dropped at once.
    const forget = () => { keep(itemId, part, null); setEdited(NOTHING); };
    return { draft: { ...initial, ...edited.fields }, set, changedMeanwhile, forget };
}

/** One row's form: its draft, its submit, the webhook address a save made, and its save bar. */
export function useSettingRow(row: DraftRowId, { itemId, initial, onRebuild, onDone, onSaved = onDone, locked }: SettingRowForm) {
    const { draft, set, changedMeanwhile, forget } = useEdited(itemId, row, initial);
    const [address, setAddress] = useState<HookAddress | null>(null);
    const { save, saving, error } = useTaskSettingsSave(itemId, initial, onRebuild);
    const submit = async (e: FormEvent) => {
        e.preventDefault();
        // Recheck the clock on submit. A tab can sit open after the selected time passes.
        if (saving || locked || !rowChanged(row, draft, initial) || !canSave(row, draft)) return;
        const done = await save(row, draft);
        if (!done.ok) return;
        forget();
        if (done.address) setAddress(done.address);
        else onSaved();
    };
    const bar: SaveState = { effect: saveEffect(draft, initial), ready: canSave(row, draft) && rowChanged(row, draft, initial), saving, locked, error, changedMeanwhile, forget };
    return { draft, set, submit, address, bar };
}
