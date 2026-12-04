/**
 * App Studio editor — operations over a whole selection.
 */
import type { AppDefinition } from '../inspector/appDefinition';
import { duplicateNode } from './definitionOps';

/** Duplicate each id in turn (the caller passes selection roots); the copies' ids, in order. */
export function duplicateNodes(def: AppDefinition | null, ids: readonly string[]) {
    let next = def;
    const newIds: string[] = [];
    for (const id of ids) {
        const res = duplicateNode(next, id);
        if (res.nodeId) { next = res.def; newIds.push(res.nodeId); }
    }
    return { def: next, newIds };
}
