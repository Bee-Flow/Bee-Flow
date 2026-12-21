import { useState } from 'react';
import { Expand } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import type { NewComponent } from '../code/appCodeApi';
import { useCodeAvailability } from '../code/useCodeAvailable';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import { useAppEditor } from '../state/AppEditorContext';
import { MAX_SCREENS } from '../state/structureOps';
import { componentsEnabled } from './componentPlacement';
import { CustomComponentDialog } from './CustomComponentButton';
import { useEditorChrome } from './EditorChromeContext';
import MenuItem from './ScreenMenuItem';
import { blankScreen, canFillScreen, focusScreen, visualScreen } from './screenPlacement';

type ScreenCommit = (next: AppDefinition) => void;
type Target = { screenId: string | null };

function screenNotice(t: TranslateFn, status: ReturnType<typeof useCodeAvailability>, target: Target, def: AppDefinition | null) {
    if (status === 'pending') return t('studio_component_ui.loading', 'Loading reusable components…');
    if (status === 'off' || !def) return t('studio_component_ui.unavailable', 'Reusable components are unavailable for this app.');
    if (target.screenId === null) return;
    const screen = def.screens?.find(s => s.id === target.screenId);
    if (!screen || !canFillScreen(def, screen)) {
        return t('studio_component_ui.screen_changed', 'This screen has changed. Close this window and choose an empty screen.');
    }
}

/** The + pill and the empty canvas offer the same choices. Where reusable components are
 * unavailable, the original one-click path to an ordinary blank screen stays intact. */
export function useScreenCreator(onCommit: ScreenCommit | undefined) {
    const { t } = useTranslation();
    const { definition, streamLock, dispatch } = useAppEditor();
    const appId = useEditorChrome()?.appId;
    const status = useCodeAvailability(appId || '', componentsEnabled(definition));
    const [target, setTarget] = useState<Target | null>(null);
    const full = (definition?.screens?.length ?? 0) >= MAX_SCREENS;
    const disabled = !onCommit || !definition || streamLock;
    const close = () => setTarget(null);
    const commit = (result: ReturnType<typeof blankScreen>) => {
        if (!result || !onCommit || streamLock) return false;
        onCommit(result.def);
        focusScreen(result, dispatch);
        dispatch({ type: 'set_recent_ids', ids: [result.screenId] });
        return true;
    };
    const blank = () => {
        if (definition && commit(blankScreen(definition, t))) close();
    };
    const add = () => {
        if (disabled || full) return;
        if (status !== 'off') setTarget({ screenId: null });
        else blank();
    };
    const place = (name: string, created?: NewComponent) => {
        if (!definition || !target || status !== 'ready') return false;
        return commit(visualScreen(definition, { name, created, targetId: target.screenId }, t));
    };
    const fillItem = (screen: AppScreen, closeMenu: () => void) => {
        if (status !== 'ready' || !definition || !canFillScreen(definition, screen)) return null;
        return <MenuItem icon={Expand} label={t('studio_component_ui.fill_screen', 'Fill screen with a component')}
            disabled={disabled} onClick={() => { closeMenu(); setTarget({ screenId: screen.id }); }} />;
    };
    const limit = full ? t('studio_apps_sections.screens.max', 'An app holds at most {n} screens.', { n: MAX_SCREENS }) : undefined;
    const picker = () => {
        if (!appId || !target) return null;
        const atLimit = full && target.screenId === null;
        return <CustomComponentDialog appId={appId} add={place} close={close} forScreen disabled={disabled || atLimit}
            notice={atLimit ? limit : screenNotice(t, status, target, definition)}
            {...(target.screenId === null ? { blank } : {})} />;
    };
    return { add, disabled: disabled || full, limit, dialog: picker(), fillItem, available: status !== 'off' };
}
