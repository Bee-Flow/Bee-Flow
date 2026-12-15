import { useCallback, useEffect, useRef } from 'react';
import { focusProblemSetting } from './focusProblemSetting';

export default function useSettingsFocus(stepId: string | null | undefined, catalogReady: boolean) {
    // A fix on the error card that means "change a setting" (other account,
    // pick another, open the setting) shows that setting: the one column 2
    // rings red from runStep.errorInfo.settingKey. False when nothing is
    // ringed, so the card explains in words instead.
    const settingsRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        // Wait for the insert menu to hand back focus. A drawer is not a
        // modal: do not take the cursor from chat, the ribbon or another field.
        const frame = requestAnimationFrame(() => {
            const settings = settingsRef.current;
            if (!settings) return;
            const doc = settings.ownerDocument;
            if (doc.querySelector('[aria-modal=true]')) return;
            const active = doc.activeElement;
            const drawer = settings.closest<HTMLElement>('[role=dialog]');
            // Run history stays mounted and its button can still own focus
            // in the first frame after "Open the setting" hides that panel.
            if (active !== doc.body && active !== drawer && !active?.closest('.hidden,[hidden],[data-step-open],[data-add-after],.react-flow__node')) return;
            // Catalog-backed fields can arrive after the drawer itself.
            if (focusProblemSetting(settings) && settings.contains(doc.activeElement)) return;
            const initial = settings.querySelector<HTMLElement>('[data-editor-entry]:enabled') ?? drawer;
            initial?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [stepId, catalogReady]);
    const onFixError = useCallback(() => {
        return focusProblemSetting(settingsRef.current);
    }, []);

    return { settingsRef, onFixError };
}
