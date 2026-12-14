/**
 * Which visual of a screen offers an export to a role: the node exists, its screen, its section and
 * every container around it show to the role, and its author turned the export on (`props.exportable`).
 * Pure: reads a definition.
 */

import { createRequire } from 'node:module';

import { isObject, listOf, walkNodes, type Obj } from '../goLive/defWalk.mts';

const nodeRequire = createRequire(import.meta.url);
const roleAllows = (o: unknown, role: string | null): boolean => (nodeRequire('../runGateRules.js') as { roleAllows: (o: unknown, role: string | null) => boolean }).roleAllows(o, role);

/** The node `nodeId` when `role` may export it, else null. */
export function exportableNode(def: unknown, nodeId: string, role: string | null): Obj | null {
    if (!nodeId) return null;
    let found: Obj | null = null;
    walkNodes(def, ({ screenId, sectionId, node, parents }) => {
        if (found || node.id !== nodeId) return;
        const d = isObject(def) ? def : {};
        const screen = listOf(d.screens).find((s) => isObject(s) && s.id === screenId);
        const section = isObject(screen) ? listOf(screen.sections).find((s) => isObject(s) && s.id === sectionId) : null;
        const props = isObject(node.props) ? node.props : {};
        if (props.exportable !== true) return;
        if (![screen, section, ...parents, node].every((x) => !x || roleAllows(x, role))) return;
        found = node;
    });
    return found;
}

/** The screen `screenId` of a definition, or null. */
export function findDefinitionScreen(def: unknown, screenId: string): Obj | null {
    const found = listOf(isObject(def) ? def.screens : []).find((s) => isObject(s) && s.id === screenId);
    return isObject(found) ? found : null;
}
