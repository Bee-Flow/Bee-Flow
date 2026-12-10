/**
 * The data model's side of an app whose data is not on the new database yet (engineMove.ts):
 * the state GET /:id/schema carried, what a save changes about it, and the notice's two
 * actions. "Edit field" opens the field in the designer; "Keep its current values" turns the
 * computed field into a plain one in the draft, so the next save moves the data.
 */
import { useCallback, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { engineStateOf, MOVED_STATE, problemsOf, problemTarget, withPlainField } from './engineMove';
import type { EngineState, MoveProblem } from './engineMove';
import type { DataModel, ModelTable } from './tablesManagerModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';

/** Which field the designer opens; `n` makes a repeated request open it again. */
export interface FieldFocus {
    id: string;
    n: number;
}

interface EngineMoveInputs {
    tables: ModelTable[];
    setModel: Dispatch<SetStateAction<DataModel | null>>;
    setSelectedId: (id: string | null) => void;
    /** Shows the Tables tab, where the designer is. */
    showTables: () => void;
    t: TranslateFn;
}

/** What a save answered, as far as the move is concerned. */
export interface MoveSaveResult {
    ok?: boolean;
    moved?: boolean;
    migrationFailed?: boolean;
    problems?: unknown;
    /** A moving save counts the values it stored as empty: did not fit their field, or named a missing row. */
    report?: { emptied?: { values?: number; relations?: number } } | null;
}

/** How many values a moving save stored as empty. */
function emptiedCount(res: MoveSaveResult): number {
    const e = res.report?.emptied;
    return (Number(e?.values) || 0) + (Number(e?.relations) || 0);
}

export function useEngineMove({ tables, setModel, setSelectedId, showTables, t }: EngineMoveInputs) {
    const [state, setState] = useState<EngineState>(MOVED_STATE);
    const [focus, setFocus] = useState<FieldFocus | null>(null);

    /** The state of a GET /:id/schema answer (or of none: an app that could not be loaded needs no notice). */
    const loaded = useCallback((res: unknown) => setState(engineStateOf(res)), []);

    /**
     * After a save: a save that moved the data ends the notice and says so (true: the success
     * message is said); a refused move shows what is left to fix.
     */
    const saved = (res: MoveSaveResult): boolean => {
        if (res.ok && res.moved) {
            setState(MOVED_STATE);
            const emptied = emptiedCount(res);
            if (emptied > 0) {
                toast.info(t('studio_app_move.saved_and_moved_emptied',
                    'Data model saved. The data of this app is now on the new database. {n} values did not fit their field and were left empty.', { n: emptied }));
            } else {
                toast.success(t('studio_app_move.saved_and_moved', 'Data model saved. The data of this app is now on the new database.'));
            }
            return true;
        }
        const problems = problemsOf(res.problems);
        if (!res.ok && res.migrationFailed && state.moveOnSave && problems.length) {
            setState((prev) => ({ ...prev, problems }));
        }
        return false;
    };

    const openField = (p: MoveProblem) => {
        const target = problemTarget(tables, p);
        if (!target) return;
        showTables();
        setSelectedId(target.table.id);
        const id = target.field?.id;
        if (id) setFocus((prev) => ({ id, n: (prev?.n || 0) + 1 }));
    };

    const keepValues = (p: MoveProblem) => {
        setModel((m) => (m ? withPlainField(m, p) : m));
        openField(p);
    };

    return { state, focus, loaded, saved, openField, keepValues };
}

export type EngineMove = ReturnType<typeof useEngineMove>;
