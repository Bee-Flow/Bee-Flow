// The file panel's part of a direct-chat turn, and its part after one:
//   - fileSelectionPayload: what the turn sends ({ fileSelection: { name, version, items } }); the
//     server reads the selected objects from the file itself, the client sends no text;
//   - fileSelectionExtras: what the user message on screen keeps, so its chips show at once (the
//     stored row carries the same `fileSelection` after a reload);
//   - useFollowFileVersions: a new version of a file arriving in the chat steps the panel to it, or
//     opens the panel when nothing else is open beside the chat. Opening another chat does not count;
//   - useSideFileInChat: that, and the file (and what is selected in it) closed when another chat opens.
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useCloseDocumentOnChatSwitch } from './useSidePanelState';
import { selectionPayload } from '../components/chat/sideFile/fileSelection';
import { latestCardVersion } from '../components/chat/sideFile/fileVersions';
import type { SideFileState } from './useSideFileState';

/** The `fileSelection` a turn carries, or nothing. */
export function fileSelectionPayload(sideFile: SideFileState | null | undefined): { fileSelection?: { name: string; version: number; items: string[] } } {
    const payload = selectionPayload(sideFile?.selection);
    return payload ? { fileSelection: payload } : {};
}

/** The selection as the sent message keeps it: refs and what each is, for its chips. */
export function fileSelectionExtras(sideFile: SideFileState | null | undefined): Record<string, unknown> {
    const payload = selectionPayload(sideFile?.selection);
    if (!payload || !sideFile?.selection) return {};
    const roles = Object.fromEntries(sideFile.selection.items.map((i) => [i.ref, i.role]));
    return { fileSelection: { ...payload, roles } };
}

/** The newest file card's name and version, as one comparable string ('' when there is none). */
const signatureOf = (messages: readonly unknown[]): string => {
    const latest = latestCardVersion(messages);
    return latest ? `${latest.name.toLowerCase()}#${latest.version}` : '';
};

export function useFollowFileVersions(
    chatId: string | null,
    messages: readonly unknown[],
    sideFile: SideFileState | null | undefined,
    otherPanelOpen: boolean,
): void {
    const signature = signatureOf(messages);
    useAdjustOnChange([chatId, signature], ([beforeChat, beforeSignature]) => {
        // A chat opened or switched: its cards were already there.
        if (!sideFile || beforeChat !== chatId || !signature || signature === beforeSignature) return;
        const latest = latestCardVersion(messages);
        if (!latest) return;
        const shown = sideFile.file;
        if (shown && shown.name.toLowerCase() === latest.name.toLowerCase()) sideFile.showVersion(null);
        else if (!shown && !otherPanelOpen) sideFile.open({ name: latest.name });
    });
}

/** The file panel in the direct chat on screen: it follows new versions and closes when another chat opens. */
export function useSideFileInChat({ directChatMode, chat, messages, sideFile, others }: {
    directChatMode: boolean;
    chat: { id?: string | null } | null | undefined;
    messages: readonly unknown[];
    sideFile: SideFileState;
    /** The other occupants of the side slot (any truthy one: it is taken). */
    others: readonly unknown[];
}): void {
    const chatId = directChatMode ? chat?.id ?? null : null;
    useCloseDocumentOnChatSwitch(chatId, !!(sideFile.file || sideFile.selection), sideFile.close);
    useFollowFileVersions(chatId, messages, sideFile, others.some(Boolean));
}
