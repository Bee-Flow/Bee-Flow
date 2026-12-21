import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { isObject } from '../state/actionSteps';
import { hasVisualComponents, visualComponentName } from './visualIdentity';

export function useVisualDefinition() {
    const definition = useOptionalAppEditor()?.definition;
    return definition && hasVisualComponents(definition) ? definition : null;
}

/** Component settings name a declaration. A change to its implementation names a file. */
export function affectedComponent(definition: AppDefinition, ref: string, t: TranslateFn) {
    const all = isObject(definition.codeComponents) ? definition.codeComponents : {};
    const entry = Object.keys(all).find(name => {
        const decl = all[name];
        return isObject(decl) && decl.visual === true &&
            (name === ref || decl.entry === ref || ref.startsWith('components/' + name + '/'));
    });
    return visualComponentName(definition, entry, t);
}

export function updateIssue(key: string, t: TranslateFn) {
    switch (key) {
        case 'build_missing':
        case 'studio_code.publish_not_built':
            return t('studio_component_ui.not_ready', 'Prepare the components before publishing this app.');
        case 'build_red':
        case 'studio_code.publish_build_failed':
            return t('studio_component_ui.not_working', 'Some components need attention. Retry the update or ask the assistant to fix them before publishing.');
        case 'build_stale':
        case 'studio_code.publish_build_stale':
            return t('studio_component_ui.update_hint', 'Update the components to use the latest changes before publishing.');
        default:
            return null;
    }
}
