/**
 * The draft of a model table's steps: what the person changed and has not published yet, kept in the
 * tab's session storage per app and table, so closing the table, opening another one or reloading the
 * page keeps it. The published table keeps feeding the app until "Publish changes". A draft equal to
 * the published steps is no draft and is forgotten. Without storage (a window that refuses it) the
 * draft lives as long as the page.
 */
import type { RecipeStep } from '@/api/studioWarehouseModels';
import { logger } from '@/utils/logger';

const PREFIX = 'beeflow:studio:recipeDraft:';

export interface RecipeDraft {
    steps: RecipeStep[];
    base?: string;
    conflict?: boolean;
    /** When it was last changed (ms since the epoch). */
    at: number;
}

const keyOf = (appId: string, tableId: string) => `${PREFIX}${appId}:${tableId}`;
const isStep = (v: unknown): v is RecipeStep => !!v && typeof v === 'object' && !Array.isArray(v);

/** The kept draft of a table, or null. */
export function readDraft(appId: string, tableId: string): RecipeDraft | null {
    try {
        const raw: unknown = JSON.parse(sessionStorage.getItem(keyOf(appId, tableId)) || 'null');
        if (!raw || typeof raw !== 'object') return null;
        const { steps, at, base, conflict } = raw as Partial<RecipeDraft>;
        if (!Array.isArray(steps) || !steps.length || !steps.every(isStep)) return null;
        return { steps, at: typeof at === 'number' ? at : 0, ...(typeof base === 'string' && { base }), ...(conflict === true && { conflict }) };
    } catch {
        return null;
    }
}

/** Keep a draft (null forgets it). */
export function writeDraft(appId: string, tableId: string, draft: RecipeDraft | null): void {
    try {
        if (draft) sessionStorage.setItem(keyOf(appId, tableId), JSON.stringify(draft));
        else sessionStorage.removeItem(keyOf(appId, tableId));
    } catch (err) {
        logger.debug('recipe draft not kept', err);
    }
}

/** Whether a table has a kept draft (the list shows "Draft" on it). */
export function hasDraft(appId: string, tableId: string): boolean {
    return readDraft(appId, tableId) !== null;
}
