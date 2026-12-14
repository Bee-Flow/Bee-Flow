/**
 * The actions a component node RUNS on a gesture: the one shared reader of
 * "which action does this node fire". Pure.
 *
 * Three consumers used to carry their own copy of this list and had to be kept
 * in step by a parity test: `collectReferencedActions` (validate/nodes.js, the
 * `action.unreachable` rule), `collectActionSites` (automationRefs.js, which button
 * runs an automation) and app_find_nodes (builderTools/findNodesTool.js). All three
 * read it here now, so a new wiring form is added in one place.
 *
 * The order is the document order of the two consumers that came before:
 * events, then the four list props in `ACTION_LIST_PROPS` order (entry order),
 * then `addRowActionId`, then `columns[].actionId`, then the wired events of a
 * custom_block that a control of its template raises, then every wired event of a react_block,
 * then the events a code_component instance wires (`props.events`).
 * Children are not visited.
 */

import { createRequire } from 'node:module';
import { nodeRefs } from '../shared/appDefinition/actionRefs.mjs';
export { ACTION_LIST_PROPS } from '../shared/appDefinition/actionRefs.mjs';

const nodeRequire = createRequire(import.meta.url);
const { EVENT_NAMES } = nodeRequire('./componentSpecs') as { EVENT_NAMES: readonly string[] };

export type ActionRef = { actionId: string; via: string; label?: string };

export function nodeActionRefs(node: unknown): ActionRef[] {
    return nodeRefs(node, EVENT_NAMES);
}
