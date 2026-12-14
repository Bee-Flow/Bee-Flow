import type { AppDefinition } from '../inspector/appDefinition';
import { isObject, ownAction } from './actionSteps';
import { findNode, updateNodeProps } from './definitionOps';
import { codeEvents } from './codeDeclarations';

export { codeEvents, declared } from './codeDeclarations';

export function acceptsAction(actions: unknown, event: Record<string, unknown>, id: string) {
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
