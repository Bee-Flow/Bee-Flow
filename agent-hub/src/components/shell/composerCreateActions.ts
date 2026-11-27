import { createContext, useContext } from 'react';
import type { CoworkMode } from '../cowork/CoworkModeSwitch';

/**
 * HOOK for the composer's plus menu (proposal 3.1, 5.1). The chat header no
 * longer carries the Chat/Cowork toggle nor the "Documents" and "Webpage"
 * pills: what they did is offered here, and the composer's plus menu
 * ("Create") reads it with `useComposerCreateActions()` and shows an entry for
 * each action that is not null:
 *
 *   cowork     send the next message as a Cowork assignment instead of a chat
 *              turn (locked once the chat has started, and in incognito);
 *   document   open one of the person's documents next to the chat (the
 *              picker is `AgentHub/DocumentPickerPopover`), or close the one
 *              that is open;
 *   webpage    the same for a webpage (`components/webpages/WebpagePickerPopover`).
 *
 * The chat views (AgentHub/DirectChatView, AgentHub/AgentChatView) provide it
 * around their composers. Outside a chat (a project's team chat, an embed)
 * there is no provider and the hook answers null.
 */
export interface PanelAction {
    /** The id of what is open next to the chat, or null. */
    openId: string | null;
    open: (id: string) => void;
    close: () => void;
}

export interface ComposerCreateActions {
    cowork: { value: CoworkMode; onChange: (mode: CoworkMode) => void; locked: boolean } | null;
    document: PanelAction | null;
    webpage: PanelAction | null;
}

export const ComposerCreateContext = createContext<ComposerCreateActions | null>(null);

/** What the plus menu may offer under "Create"; null outside a chat. */
export function useComposerCreateActions(): ComposerCreateActions | null {
    return useContext(ComposerCreateContext);
}
