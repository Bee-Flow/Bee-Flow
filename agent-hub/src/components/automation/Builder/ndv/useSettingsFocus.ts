import { useCallback, useEffect, useRef } from 'react';
import { focusProblemSetting } from './focusProblemSetting';

export default function useSettingsFocus(stepId?: string | null) {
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
            const doc = settings?.ownerDocument;
            const active = doc?.activeElement;
            if (!settings || !doc || doc.querySelector('[aria-modal=true]')) return;
            if (active !== doc.body && !active?.closest('[data-step-open],[data-add-after],.react-flow__node')) return;
            const initial = settings.querySelector<HTMLElement>('[data-editor-entry]:enabled')
                ?? settings.closest<HTMLElement>('[role=dialog]');
            initial?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [stepId]);
    const onFixError = useCallback(() => {
        return focusProblemSetting(settingsRef.current);
    }, []);

    return { settingsRef, onFixError };
}
