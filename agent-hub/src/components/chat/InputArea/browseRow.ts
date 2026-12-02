import { AppWindow } from 'lucide-react';
import scopedStorage from '@/utils/scopedStorage';
import type { ComposerTool, ComposerToolsProps } from './composerTools';

/**
 * Browse websites in the "+" menu: Bee may open sites in a browser (browse_web), a switch of its own beside Search the
 * internet, kept like that one (it stays as it was set). Only where the composer can offer it.
 *
 * It is a deeper way onto the internet, so it is never on while Search the internet is off (or blocked, or refused for
 * this chat): then it shows off and greyed, with one line why, and what it was set to comes back with the search. The
 * turn request and the server apply the same rule.
 */
export function browseRow(p: ComposerToolsProps): ComposerTool | false {
    const { t, canBrowseWeb, browseWebEnabled = true, setBrowseWebEnabled } = p;
    if (!canBrowseWeb || !setBrowseWebEnabled) return false;
    const searchOn = p.webSearchEnabled && !p.webSearchBlocked && !p.webSearchUnavailable;
    const row: ComposerTool = {
        id: 'browse-web', group: 'mode', kind: 'toggle', icon: AppWindow,
        label: t('chat_state.browse_web', 'Browse websites'),
        on: searchOn && browseWebEnabled,
        changed: searchOn && !browseWebEnabled,
        disabled: !searchOn,
        hint: t('chat_state.browse_web_hint', 'Bee may open websites in a browser, for pages a search cannot read'),
    };
    if (!searchOn) return { ...row, note: t('chat_state.browse_web_needs_search', 'Needs Search the internet on') };
    return {
        ...row,
        onSelect: () => {
            const next = !browseWebEnabled;
            setBrowseWebEnabled(next);
            scopedStorage.setItem('browseWebEnabled', String(next));
        },
    };
}
