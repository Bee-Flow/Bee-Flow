import { AppWindow } from 'lucide-react';
import scopedStorage from '@/utils/scopedStorage';
import type { ComposerTool, ComposerToolsProps } from './composerTools';

/**
 * Browse websites in the "+" menu: Bee may open sites in a browser (browse_web), a switch of its own beside Search the
 * internet, kept like that one (it stays as it was set). Only where the composer can offer it.
 */
export function browseRow(p: ComposerToolsProps): ComposerTool | false {
    const { t, canBrowseWeb, browseWebEnabled = true, setBrowseWebEnabled } = p;
    if (!canBrowseWeb || !setBrowseWebEnabled) return false;
    return {
        id: 'browse-web', group: 'mode', kind: 'toggle', icon: AppWindow,
        label: t('chat_state.browse_web', 'Browse websites'),
        on: browseWebEnabled,
        changed: !browseWebEnabled,
        hint: t('chat_state.browse_web_hint', 'Bee may open websites in a browser, for pages a search cannot read'),
        onSelect: () => {
            const next = !browseWebEnabled;
            setBrowseWebEnabled(next);
            scopedStorage.setItem('browseWebEnabled', String(next));
        },
    };
}
