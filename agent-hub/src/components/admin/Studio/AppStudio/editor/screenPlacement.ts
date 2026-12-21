import { publicScreenIds } from '@shared/appDefinition/codeOps.mjs';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { NewComponent } from '../code/appCodeApi';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import { limits } from '../runtime/catalogSnapshot.generated.json';
import type { AppEditorAction } from '../state/appEditorState';
import { changeCodeLayout, screenComponent } from '../state/codeLayout';
import { addScreen, addSection, findScreen, insertNode } from '../state/definitionOps';
import { MAX_SCREENS } from '../state/structureOps';
import { componentsEnabled, withNewComponent } from './componentPlacement';
import { buildNode } from './dnd';
import { visualComponentName, visualDeclaration } from './visualIdentity';

type ScreenEdit = { def: AppDefinition; screenId: string };
type Placement = { name: string; created?: NewComponent | undefined; targetId: string | null };

/** A new placement has its own identity, even when the same component is already a screen. */
function nextScreenName(screens: AppScreen[], label: string) {
    const taken = new Set(screens.map(screen => String(screen.name ?? '').trim().toLowerCase()));
    const fit = (suffix: string) => label.slice(0, limits.MAX_NAME_LEN - suffix.length)
        .replace(/[\uD800-\uDBFF]$/u, '').trimEnd() + suffix;
    let name = fit('');
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
        name = fit(' ' + n);
    }
    return name;
}

export function blankScreen(def: AppDefinition, t: TranslateFn, label?: string): ScreenEdit | null {
    const screens = def.screens ?? [];
    if (screens.length >= MAX_SCREENS) return null;
    const name = label ?? t('app_studio.screens.default_name', 'Screen {n}', { n: screens.length + 1 });
    const result = addScreen(def, { name: nextScreenName(screens, name) });
    if (screens.length) return result;
    return { ...result, def: { ...result.def, homeScreenId: result.screenId } };
}

export function canFillScreen(def: AppDefinition, screen: AppScreen) {
    if (!componentsEnabled(def) || publicScreenIds(def).has(screen.id)) return false;
    if (screen.kind && screen.kind !== 'page') return false;
    const sections = screen.sections ?? [];
    if (!Array.isArray(sections)) return false;
    if (!sections.length) return true;
    if (sections.length !== 1 || !sections[0]?.id) return false;
    const children = sections[0].children ?? [];
    return Array.isArray(children) && !children.length;
}

/** Keep an empty screen's id, access, actions and section settings. Never discard an existing layout. */
function emptyTarget(def: AppDefinition, screenId: string): ScreenEdit | null {
    const screen: AppScreen | null = findScreen(def, screenId);
    if (!screen || !canFillScreen(def, screen)) return null;
    return { def: screen.sections?.length ? def : addSection(def, screenId).def, screenId };
}

/** Use the very same node and full-width layout as inserting on a page and choosing Fill screen.
 * Only hand the editor the final definition, so creation is one undo operation. */
export function visualScreen(def: AppDefinition, { name, created, targetId }: Placement, t: TranslateFn): ScreenEdit | null {
    if (!componentsEnabled(def) || (created && created.name !== name)) return null;
    const draft = withNewComponent(def, created);
    if (!draft) return null;
    const label = visualComponentName(draft, name, t);
    if (!label) return null;
    const target = targetId === null ? blankScreen(draft, t, label) : emptyTarget(draft, targetId);
    if (!target) return null;
    const parentId = findScreen(target.def, target.screenId)?.sections?.[0]?.id;
    const node = buildNode('code_component', name, t);
    if (!parentId || !node) return null;
    const inserted = insertNode(target.def, { screenId: target.screenId, parentId, node });
    if (!inserted.nodeId) return null;
    const next = changeCodeLayout(inserted.def, target.screenId);
    if (next === inserted.def) return null;
    return { def: next, screenId: target.screenId };
}

/** A full screen opens ready for editing. A selection from the previous page must not follow it. */
export function focusScreen({ def, screenId }: ScreenEdit, dispatch: (action: AppEditorAction) => void) {
    const screen = def.screens?.find(item => item.id === screenId);
    if (!screen) return;
    dispatch({ type: 'set_screen', screenId });
    const component = screen.kind === 'code' ? screenComponent(def, screen) : null;
    if (component && visualDeclaration(def, component.name)) {
        dispatch({ type: 'select_part', nodeId: component.id, id: null });
    } else {
        dispatch({ type: 'clear_selection' });
    }
}
