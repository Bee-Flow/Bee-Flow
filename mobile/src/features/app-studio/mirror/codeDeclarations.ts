// GENERATED from agent-hub/src/components/admin/Studio/AppStudio/state/codeDeclarations.ts by scripts/gen-shared-mirror.mjs — do not edit
import type { AppDefinition, AppNode } from '../core/types';
import { isObject } from './actionSteps';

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
