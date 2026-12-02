// One key moves the focus between the chat and the file panel beside it: Alt+P. Matched on the physical key
// (`code`), because with Alt held macOS types "π" and the typed key is not "p". Alt+P is not a browser shortcut and
// no other part of the app uses it (Alt+M is the builder's work mode, Ctrl/Cmd+K search).
export const PANEL_SHORTCUT_LABEL = 'Alt+P';

interface ShortcutEvent {
    code?: string;
    key?: string;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
}

export function isPanelShortcut(e: ShortcutEvent): boolean {
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
        && (e.code === 'KeyP' || (!e.code && (e.key || '').toLowerCase() === 'p'));
}
