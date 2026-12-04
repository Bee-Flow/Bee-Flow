/**
 * App Studio editor — action references of a node subtree. A copied subtree
 * carries the ids of the actions of the app it came from; these helpers decide
 * which of them the target app can keep.
 */
import type { AppNode } from '../inspector/appDefinition';
import { NODE_ACTION_LISTS, NODE_EVENTS, nodeWithoutAction } from './definitionOps';
import { slotActionIds } from '@shared/appDefinition/clientTriggers.mjs';

/** Every action id one node refers to, through its event slots and the six action surfaces. */
function actionIdsOf(node: AppNode, into: Set<string>) {
    const add = (id: unknown) => { if (typeof id === 'string' && id) into.add(id); };
    for (const ev of NODE_EVENTS) slotActionIds(node[ev]).forEach(add);
    const props = (node.props && typeof node.props === 'object') ? node.props : {};
    const entries = [...NODE_ACTION_LISTS.flatMap((key) => (Array.isArray(props[key]) ? props[key] : [])),
        ...(Array.isArray(props.columns) ? props.columns : [])];
    for (const e of entries) add(e?.actionId);
    add(props.addRowActionId);
}

/**
 * A copied subtree for a definition whose actions are `actions`: every reference to an action
 * that is not there is dropped, the way removeAction would have done it. A node copied from
 * another app (or after its action was deleted) would otherwise show as wired on the canvas
 * until the server's canonicalizer strips the reference at save.
 */
export function withoutUnknownActions(root: AppNode, actions: Record<string, unknown> | null | undefined): AppNode {
    const known = actions && typeof actions === 'object' ? actions : {};
    const used = new Set<string>();
    const collect = (n: AppNode) => { actionIdsOf(n, used); (n.children || []).forEach(collect); };
    collect(root);
    let out = root;
    for (const id of used) {
        if (id in known) continue;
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
