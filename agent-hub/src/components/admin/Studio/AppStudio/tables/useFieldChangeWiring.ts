import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import useConfirm from '@/components/shared/useConfirm';
import useTranslation from '@/hooks/useTranslation';

import { goLiveApi } from '../tests/goLiveApi';
import type { GoLivePolicy } from '../tests/goLiveApi';
import { fieldChangeApi, fieldChangesKey, isOpenChange } from './fieldChangeApi';
import type { FieldChange } from './fieldChangeApi';
import { keptText } from './fieldChangeText';
import type { ModelField, ModelTable } from './tablesManagerModel';
import type { DataModelState } from './useDataModel';

const storedRule = (f: ModelField): string | null => (f.computed && f.computed.stored ? String(f.computed.expr ?? '') : null);

/**
 * Whether the draft of a saved table changes a saved field in place: its type, required, unique or
 * stored rule. Under `off` such a save is live at once: the panel says so, and the save asks first.
 */
export function changedInPlace(table: ModelTable, saved: ModelTable | null): boolean {
    if (!saved) return false;
    const before = new Map((saved.fields || []).filter((f) => f.id).map((f) => [f.id, f]));
    return (table.fields || []).some((f) => {
        const was = f.id ? before.get(f.id) : undefined;
        return !!was && (f.type !== was.type || !!f.required !== !!was.required || !!f.unique !== !!was.unique || storedRule(f) !== storedRule(was));
    });
}

/**
 * How long a restore point made now keeps its values (0: until the app is removed); null until
 * known; false when this server keeps none (its app data is not on Postgres).
 */
function useKeepDays(appId: string | null | undefined, enabled = true): number | null | false {
    const q = useQuery({
        queryKey: ['studioRestorePoints', appId, 'keepDays'], queryFn: () => fieldChangeApi.restorePoints(appId as string),
        enabled: !!appId && enabled, staleTime: 5 * 60_000,
    });
    if (q.data?.keeps === false) return false;
    return typeof q.data?.keepDays === 'number' ? q.data.keepDays : null;
}

/**
 * The type the safe change starts from for a conversion's target: a whole number is a number field
 * (the route fills a number; the subtype is set on the new field afterwards in the designer).
 */
export const routeTypeOf = (to: string | undefined): string | undefined => (to === 'integer' ? 'number' : to);

/**
 * The tables panel's side of the safe field change (SafeFieldChangeWizard): which table and field
 * it is open for, the app's go-live policy (`block` offers no change in place; under `off` the
 * dialogs say a save is live at once), whether the app is live (a save of its data model is live at
 * once, and the designer offers the safe route first), the new fields of the changes on their way
 * (they go with their change, not on their own), a change in place into the draft, and loading the
 * model again after a step changed it on the server. `isPublished`: the app record's own flag, the
 * one the server's check of a model save reads; without it the go-live view decides.
 */
export function useFieldChangeWiring(appId: string, data: DataModelState, refetchSaved: () => unknown, isPublished?: boolean | null) {
    const [target, setTarget] = useState<{ tableId: string; fieldId: string | null; toType?: string } | null>(null);
    // Unsaved changes ask for it too: a change in place under `off` says it is live at once (changedInPlace).
    const wanted = !!target || !!data.refusal || data.dirty;
    const view = useQuery({ queryKey: ['studioGoLivePolicy', appId], queryFn: () => goLiveApi.preview(appId), enabled: !!appId && wanted, staleTime: 60_000 });
    const policy: GoLivePolicy | null = view.data?.policy?.policy ?? null;
    const changes = useQuery({ queryKey: fieldChangesKey(appId), queryFn: () => fieldChangeApi.list(appId), enabled: !!appId });
    const running = useMemo(() => new Set((changes.data?.changes || []).filter(isOpenChange).map((c) => c.toFieldId)), [changes.data]);
    const table = target ? data.tables.find((tb) => tb.id === target.tableId) || null : null;
    const inPlace = (tableId: string, fieldId: string, change: FieldChange) => {
        const { key: _key, name: _name, computed: _computed, ...props } = change;
        data.patchModel(data.tables.map((tb: ModelTable) => (tb.id !== tableId ? tb : {
            ...tb, fields: (tb.fields || []).map((f) => (f.id === fieldId ? { ...f, ...props } : f)),
        })));
    };
    return {
        policy,
        /** The app is published: its data model is the live one too. Null until known. */
        live: typeof isPublished === 'boolean' ? isPublished : (view.data ? view.data.firstPublication === false : null),
        running,
        target: table && target ? { table, fieldId: target.fieldId, toType: target.toType } : null,
        /** `toType`: the type the person picked in the designer, which the panel starts from. */
        open: (tableId: string, fieldId: string | null, toType?: string) => setTarget({ tableId, fieldId, ...(toType ? { toType } : {}) }),
        close: () => setTarget(null),
        inPlace,
        reloaded: () => { void data.reload(); refetchSaved(); },
    };
}

export type FieldChangeWiring = ReturnType<typeof useFieldChangeWiring>;

/** The field with the saved field's type back (and its subtype, or none when the saved one had none). */
function withSavedType(f: ModelField, saved: ModelField): ModelField {
    const { subtype: _subtype, ...rest } = f as ModelField & { subtype?: unknown };
    const savedSubtype = (saved as ModelField & { subtype?: unknown }).subtype;
    return { ...rest, type: saved.type, ...(savedSubtype !== undefined ? { subtype: savedSubtype } : {}) } as ModelField;
}

/** Whether a save of this draft changes a saved field of a live app in place, under `off` (it reaches the live version at once). */
export function changesLiveInPlace(change: Pick<FieldChangeWiring, 'live' | 'policy'>, tables: ModelTable[], savedTables: ModelTable[]): boolean {
    if (change.live !== true || change.policy !== 'off') return false;
    const saved = new Map(savedTables.map((tb) => [tb.id, tb]));
    return tables.some((tb) => changedInPlace(tb, saved.get(tb.id) || null));
}

/**
 * What the panel says and offers around a change of a live app's data: a save is live at once (the
 * save says so, and under `off` a save that changes a saved field in place asks first), values a
 * save takes away are kept in a restore point until a day in the person's locale (`kept`), and the
 * safe route from the designer (`changeSafely`: the draft keeps the saved type, the change panel
 * starts from the type picked).
 */
export function useSafeRoute(appId: string, data: DataModelState, change: FieldChangeWiring, savedTables: ModelTable[], save: () => Promise<boolean>) {
    const { t, resolvedLocale } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const { setLive } = data;
    useEffect(() => { setLive(change.live === true); }, [setLive, change.live]);
    const keepDays = useKeepDays(appId, !!data.refusal || !!data.confirmDeleteId || change.live === true);
    const changeSafely = (tableId: string, fieldId: string, toType?: string) => {
        const saved = savedTables.find((tb) => tb.id === tableId)?.fields?.find((f) => f.id === fieldId);
        if (saved?.type) {
            data.patchModel(data.tables.map((tb) => (tb.id !== tableId ? tb : {
                ...tb, fields: (tb.fields || []).map((f) => (f.id === fieldId ? withSavedType(f, saved) : f)),
            })));
        }
        change.open(tableId, fieldId, routeTypeOf(toType));
    };
    const saveLive = async (): Promise<boolean> => {
        if (changesLiveInPlace(change, data.tables, savedTables) && !await confirm({
            title: t('studio_tests.inplace_confirm_title', 'Change the live app now?'),
            description: t('studio_tests.inplace_confirm', 'This save changes fields the live app uses, and the live app gets the change as soon as you save.'),
            confirmLabel: t('studio_tests.inplace_confirm_save', 'Save'),
            cancelLabel: t('common.cancel', 'Cancel'),
        })) return false;
        return save();
    };
    return { kept: keptText(t, keepDays, resolvedLocale), changeSafely, saveLive, confirmDialog };
}
