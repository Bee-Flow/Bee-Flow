import { designAreas } from '@shared/appDefinition/designChanges.mts';
import { menuChange } from '@shared/appDefinition/menuAppearance.mts';
import { sameJsonValue } from '@shared/format/sameJsonValue.mjs';
import { collectIds } from '../state/definitionOps';

/** A component (or nested container) of an app definition. */
interface DefNode {
    id?: string | null;
    children?: DefNode[];
    [key: string]: unknown;
}

interface DefSection extends DefNode {
    children?: DefNode[];
}

interface DefScreen {
    id?: string | null;
    sections?: DefSection[];
    [key: string]: unknown;
}

/** An app definition, as far as the diff reads it. */
export interface AppDefinitionLike {
    screens?: DefScreen[];
    actions?: Record<string, unknown>;
    [key: string]: unknown;
}

interface IndexEntry {
    own: unknown;
    screenId: string | null;
}

/**
 * App Studio AI builder — cheap, pure diff between two app definitions.
 *
 * diffDefinitions(prevDef, nextDef) → {
 *   addedIds        Set — ids present in next but not in prev (screens,
 *                         sections, components and actions)
 *   changedIds      Set — ids present in both whose OWN shape changed
 *                         (shallow: a container is not "changed" just
 *                         because a descendant changed)
 *   areas           Changes to shared app settings, parts or layout
 *   menu            Navigation or screen order changed (no canvas id)
 *   addedOnScreens  Set — screen ids where at least one addition landed
 *                         (a brand-new screen counts as its own addition)
 * }
 *
 * Used per `draft` SSE event to pulse just-added nodes and follow the AI to
 * the screen it is editing. Compare each owner's JSON without its children.
 * Postgres can return the same object with its keys in a different order.
 */
export function diffDefinitions(prevDef: AppDefinitionLike | null | undefined, nextDef: AppDefinitionLike | null | undefined) {
    const addedIds = new Set<string>();
    const changedIds = new Set<string>();
    const addedOnScreens = new Set<string>();
    const areas = designAreas(prevDef, nextDef);
    const menu = menuChange(prevDef, nextDef);
    if (!nextDef) return { addedIds, changedIds, addedOnScreens, menu, areas };

    const prevIds = collectIds(prevDef || {});
    const prevIndex = indexDefinition(prevDef);

    for (const [id, entry] of indexDefinition(nextDef)) {
        if (!prevIds.has(id)) {
            addedIds.add(id);
            if (entry.screenId) addedOnScreens.add(entry.screenId);
        } else {
            const before = prevIndex.get(id);
            if (before && !sameJsonValue(before.own, entry.own)) changedIds.add(id);
        }
    }
    return { addedIds, changedIds, addedOnScreens, menu, areas };
}

/** id → { sig, screenId } for every screen/section/component/action. */
function indexDefinition(def: AppDefinitionLike | null | undefined): Map<string, IndexEntry> {
    const map = new Map<string, IndexEntry>();
    for (const screen of def?.screens || []) {
        const screenId = screen.id ?? null;
        if (screenId != null) {
            map.set(screenId, { own: without(screen, 'sections'), screenId });
        }
        for (const section of screen.sections || []) {
            if (section.id != null) {
                map.set(section.id, { own: without(section, 'children'), screenId });
            }
            walk(section.children, (node) => {
                if (node.id != null) {
                    map.set(node.id, { own: without(node, 'children'), screenId });
                }
            });
        }
    }
    for (const [actionId, action] of Object.entries(def?.actions || {})) {
        map.set(actionId, { own: action, screenId: null });
    }
    return map;
}

function walk(children: DefNode[] | undefined, visit: (node: DefNode) => void): void {
    for (const node of children || []) {
        visit(node);
        if (Array.isArray(node.children)) walk(node.children, visit);
    }
}

function without(obj: Record<string, unknown>, key: string) {
    if (!Object.hasOwn(obj, key)) return obj;
    const copy = { ...obj };
    delete copy[key];
    return copy;
}
