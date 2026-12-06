/**
 * A surface's data model as the person sees it: the AI's model (the fold in ./conversation.ts) with the person's own
 * edits on top. Inputs write their value straight into the local model (two-way binding); an edit stands until the AI
 * updates that path, or a path above or below it, after the edit was made: then the AI's value wins for that path.
 */
import { setPointer } from '@shared/a2ui/index.mjs';
import { normalisePath } from './conversation';

export interface LocalEdit {
    /** The absolute JSON Pointer the input is bound to. */
    path: string;
    value: unknown;
    /** How many AI updates of this surface there were when the edit was made. */
    seen: number;
}

/** Whether two pointers touch the same part of the model (one is the other, or lies inside it). */
export function pathsOverlap(a: string, b: string): boolean {
    const x = normalisePath(a);
    const y = normalisePath(b);
    if (x === '' || y === '' || x === y) return true;
    return x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/** The edits list after one more edit: the newest per path, kept in the order they were made. */
export function addEdit(edits: readonly LocalEdit[], edit: LocalEdit): LocalEdit[] {
    return [...edits.filter(e => e.path !== edit.path), edit];
}

/** The model the surface draws: the AI's model with every edit that no later AI update overruled. */
export function effectiveModel(
    serverModel: Record<string, unknown>,
    edits: readonly LocalEdit[],
    updates: readonly string[],
): Record<string, unknown> {
    let model = serverModel;
    for (const edit of edits) {
        const overruled = updates.slice(edit.seen).some(p => pathsOverlap(p, edit.path));
        if (!overruled) model = setPointer(model, edit.path, edit.value) as Record<string, unknown>;
    }
    return model;
}
