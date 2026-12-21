// GENERATED from agent-hub/src/components/admin/Studio/AppStudio/editor/visualIdentity.ts by scripts/gen-shared-mirror.mjs — do not edit
import type { TranslateFn } from '@/core/i18n';
import type { AppNode } from '../core/types';
import { isObject } from './actionSteps';

type NamedNode = { type?: string; props?: AppNode['props'] };

/** A reusable component keeps its display name on the declaration, shared by every placement.
 * Never infer its kind from an internal name or from another component on the same screen. */
export function visualDeclaration(definition: unknown, name: unknown) {
    if (typeof name !== 'string' || !isObject(definition)) return null;
    const all = definition.codeComponents;
    if (!isObject(all) || !Object.hasOwn(all, name)) return null;
    const decl = all[name];
    return isObject(decl) && decl.visual === true ? decl : null;
}

export function hasVisualComponents(definition: unknown): boolean {
    const all = isObject(definition) ? definition.codeComponents : null;
    return isObject(all) && Object.values(all).some(item => isObject(item) && item.visual === true);
}

export function visualComponentName(definition: unknown, name: unknown, t: TranslateFn | null = null) {
    const decl = visualDeclaration(definition, name);
    if (!decl) return null;
    const label = typeof decl.label === 'string' ? decl.label.trim() : '';
    if (label && label !== name) return label;
    // The builder can also use its internal identifier as the default label.
    if (typeof name === 'string' && !/^Part[0-9a-f]{12}$/i.test(name)) {
        const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
        if (words) return words;
    }
    return t ? t('app_studio.shell.component', 'Component') : 'Component';
}

export function visualNodeName(definition: unknown, node?: NamedNode | null, t: TranslateFn | null = null) {
    return node?.type === 'code_component' ? visualComponentName(definition, node.props?.component, t) : null;
}

export function visualKind(t: TranslateFn | null = null) {
    return t ? t('studio_component_ui.kind', 'Reusable component') : 'Reusable component';
}
