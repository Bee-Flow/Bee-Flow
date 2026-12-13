import { slotActionIds } from '@shared/appDefinition/clientTriggers.mjs';
import type { AppNode } from '../inspector/appDefinition';
import { isObject } from './actionSteps';

/** Include dormant template mappings when cleaning a definition, even when no button currently emits the event. */
function holderOf(node: AppNode) {
    if (node.type === 'code_component') return node.props;
    if (node.type === 'react_block' || node.type === 'custom_block') return node.props?.block;
    return undefined;
}

export function storedComponentActions(node: AppNode) {
    const holder = holderOf(node);
    if (!isObject(holder) || !isObject(holder.events)) return [];
    return Object.entries(holder.events).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1]);
}

export function mapComponentActions(node: AppNode, transform: (id: string) => string | null): AppNode {
    const holder = holderOf(node);
    if (!isObject(holder) || !isObject(holder.events)) return node;
    const events = { ...holder.events };
    let changed = false;
    for (const [name, id] of storedComponentActions(node)) {
        const replacement = transform(id);
        if (replacement === id) continue;
        changed = true;
        if (replacement === null) delete events[name];
        else events[name] = replacement;
    }
    if (!changed) return node;
    const next = { ...holder, events };
    const props = node.type === 'code_component' ? next : { ...node.props, block: next };
    return { ...node, props };
}

export function remapEvents(node: AppNode, events: string[], ids: Map<unknown, string>) {
    const result = mapComponentActions(node, (id) => ids.get(id) ?? id);
    let next = result;
    for (const name of events) {
        const slot = node[name];
        const list = slotActionIds(slot);
        if (!list.some(id => ids.has(id))) continue;
        const mapped = list.map(id => ids.get(id) ?? id);
        next = { ...next, [name]: Array.isArray(slot) ? mapped : mapped[0] };
    }
    return next;
}
