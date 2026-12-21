import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { hasVisualComponents, visualComponentName, visualKind, visualNodeName } from '../editor/visualIdentity';
import { findNode } from '../state/definitionOps';
import { isObject } from '../state/actionSteps';

/** The assistant's public timeline describes edits in the language of the editor. Code
 * and compiler messages stay out of the visual editing flow. */
const STEPS: Record<string, { key: string; en: string }> = {
    app_code_build: { key: 'studio_component_ui.step_prepare', en: 'Prepared a component update' },
    app_code_component: { key: 'studio_component_ui.step_setup', en: 'Set up a reusable component' },
    app_code_delete: { key: 'studio_component_ui.step_remove', en: 'Removed part of a component' },
    app_code_edit: { key: 'studio_component_ui.step_change', en: 'Updated a component' },
    app_code_export: { key: 'studio_component_ui.step_export', en: 'Exported components' },
    app_code_import: { key: 'studio_component_ui.step_import', en: 'Imported components' },
    app_code_list: { key: 'studio_component_ui.step_list', en: 'Reviewed the available components' },
    app_code_promote_block: { key: 'studio_component_ui.step_reuse', en: 'Made a component reusable' },
    app_code_read: { key: 'studio_component_ui.step_read', en: 'Reviewed a component' },
    app_code_render: { key: 'studio_component_ui.step_preview', en: 'Previewed a component' },
    app_code_screen: { key: 'studio_component_ui.step_screen', en: 'Set up a screen' },
    app_code_types: { key: 'studio_component_ui.step_settings', en: 'Checked component settings' },
    app_code_write: { key: 'studio_component_ui.step_change', en: 'Updated a component' },
};

export function componentStep(name: string, args: unknown, definition?: AppDefinition | null) {
    if (!Object.hasOwn(STEPS, name)) return null;
    if (isObject(args) && args.visual === true) return STEPS[name];
    if (definition && (!isObject(definition.codeComponents) || !Object.keys(definition.codeComponents).length)) return STEPS[name];
    return hasVisualComponents(definition) ? STEPS[name] : null;
}

export function addedComponentLabel(definition: AppDefinition | null | undefined, added: {
    id?: string | number; type?: string; label?: string | null;
}, t: TranslateFn | null) {
    if (!definition || added.type !== 'code_component') return null;
    const node = typeof added.id === 'string' ? findNode(definition, added.id)?.node : undefined;
    if (node) return visualNodeName(definition, node, t);
    // A provisional placement is listed before the new component is committed.
    if (!isObject(definition.codeComponents) || !Object.keys(definition.codeComponents).length) return visualKind(t);
    return visualComponentName(definition, added.label, t) ?? (hasVisualComponents(definition) ? visualKind(t) : null);
}
