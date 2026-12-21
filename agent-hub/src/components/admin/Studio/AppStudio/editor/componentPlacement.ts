import type { NewComponent } from '../code/appCodeApi';
import type { AppDefinition } from '../inspector/appDefinition';
import { isObject } from '../state/actionSteps';

export function componentsEnabled(definition: unknown): boolean {
    return isObject(definition) && !(isObject(definition.code) && typeof definition.code.off === 'string');
}

/** Add the declaration, its build and the first placement in one editor commit. */
export function withNewComponent(definition: AppDefinition | null, created?: NewComponent): AppDefinition | null {
    if (!created) return definition;
    if (!definition || !componentsEnabled(definition) || created.declaration?.visual !== true) return null;
    const pin = created.pin;
    if (![pin?.tree, pin?.build, pin?.schema].every(id => typeof id === 'string' && id.length)) return null;
    const current = isObject(definition.codeComponents) ? definition.codeComponents : {};
    if (!created.name || Object.hasOwn(current, created.name)) return null;
    return { ...definition, code: pin, codeComponents: { ...current, [created.name]: created.declaration } };
}
