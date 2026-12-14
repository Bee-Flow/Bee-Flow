/**
 * App Studio editor — action references of a node subtree. A copied subtree
 * carries the ids of the actions of the app it came from; these helpers decide
 * which of them the target app can keep.
 */
import type { AppNode } from '../inspector/appDefinition';
import { NODE_EVENTS, nodeWithoutAction } from './definitionOps';
import { nodeRefs } from '@shared/appDefinition/actionRefs.mjs';
import { storedComponentActions } from './componentEvents';

function actionIdsOf(node: AppNode, into: Set<string>) {
    for (const { actionId } of nodeRefs(node, NODE_EVENTS)) into.add(actionId);
    for (const [, id] of storedComponentActions(node)) into.add(id);
}

export function withoutUnknownActions(root: AppNode, actions: Record<string, unknown> | null | undefined): AppNode {
    const known = actions && typeof actions === 'object' ? actions : {};
    const used = new Set<string>();
    const collect = (n: AppNode) => { actionIdsOf(n, used); (n.children || []).forEach(collect); };
    collect(root);
    let out = root;
    for (const id of used) {
        if (Object.hasOwn(known, id)) continue;
        const strip = (n: AppNode): AppNode => {
            const self = nodeWithoutAction(n, id);
            if (!Array.isArray(self.children)) return self;
            const children = self.children.map(strip);
            return children.some((c, i) => c !== self.children![i]) ? { ...self, children } : self;
        };
        out = strip(out);
    }
    return out;
}
