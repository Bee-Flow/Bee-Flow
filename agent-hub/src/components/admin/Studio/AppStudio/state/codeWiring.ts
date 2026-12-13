import type { AppDefinition, AppNode } from '../inspector/appDefinition';
import { isObject, ownAction } from './actionSteps';
import { findNode, updateNodeProps } from './definitionOps';

type Obj = Record<string, unknown>;

/** Only declarations that belong to this component can become instance settings. */
export function declared(definition: unknown, name: string, part = 'props'): Array<[string, Obj]> {
    const all = isObject(definition) && isObject(definition.codeComponents) ? definition.codeComponents : {};
    const decl = Object.hasOwn(all, name) && isObject(all[name]) ? all[name] : null;
    const list = decl && isObject(decl[part]) ? decl[part] : {};
    return Object.entries(list).filter((entry): entry is [string, Obj] => isObject(entry[1]));
}

export function codeEvents(definition: AppDefinition | null, node?: AppNode) {
    const component = node?.props?.component;
    if (node?.type !== 'code_component' || typeof component !== 'string') return [];
    return declared(definition, component, 'events');
}

export function acceptsAction(actions: unknown, event: Obj, id: string) {
    const action = ownAction(actions, id);
    return !!action && (event.returns !== true || isObject(action.resultShape));
}

export function linkCodeEvent(definition: AppDefinition, nodeId: string, name: string, actionId: string) {
    const node = findNode(definition, nodeId)?.node;
    const event = codeEvents(definition, node).find(([key]) => key === name)?.[1];
    if (!event || !acceptsAction(definition.actions, event, actionId)) return definition;
    const current = isObject(node?.props?.events) ? node.props.events : {};
    if (Object.hasOwn(current, name) && current[name]) return definition;
    return updateNodeProps(definition, nodeId, { events: { ...current, [name]: actionId } });
}
