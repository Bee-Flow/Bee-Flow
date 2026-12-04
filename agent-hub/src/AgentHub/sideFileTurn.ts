// The file panel's part of a direct-chat turn, and its part after one:
//   - fileSelectionPayload: what the turn sends ({ fileSelection: { name, version, items, pageCount? } });
//     the server reads selected objects and cells from the file itself; only text selected on a page
//     of a Word file or a PDF goes as the text the page shows. A resent message (an edit or a retry)
//     carries the selection it was first sent with, not the panel's;
//   - fileSelectionExtras: what the user message on screen keeps, so its chips show at once (its own
//     items as `selected`; the stored row carries refs and roles after a reload);
//   - useFollowFileVersions: a new version of a file arriving in the chat steps the panel to it, or
//     opens the panel when nothing else is open beside the chat. Opening another chat does not count;
//   - useSideFileInChat: that, the file (and what is selected in it) closed when another chat opens, a file
//     another page handed to this chat (fileOpenHandoff.parkFileOpen) shown once the chat is on screen with its messages,
//     what a chat had open beside it shown again when it opens again (chatPanelMemory.ts), and a Bee Flow document
//     tied to the chat Edit opened for it (documentChat.ts).
import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import { useAbandonNewFileMutation } from '@/api/queries/newFileAbandon';
import { focusChatBox } from '../components/chat/sideFile/sideFileEvents';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { handedFileOpen, onFileOpenParked, takeFileOpen } from '../components/chat/sideFile/fileOpenHandoff';
import { useCloseDocumentOnChatSwitch } from './useSidePanelState';
import type { FileSelection } from '../components/chat/sideFile/fileSelection';
import { selectionPayload, storedItems, type SelectionPayload } from '../components/chat/sideFile/selectionChips';
import { fileVersionsOf, latestCardVersion, type FileVersion } from '../components/chat/sideFile/fileVersions';
import type { SideFileState } from './useSideFileState';
import { useChatPanelMemory } from './chatPanelMemory';
import { useDocumentChat } from './documentChat';
import { documentParkedForChat } from '../components/chat/documentHandoff';

/**
 * The composer's placeholder beside a file: about what is pointed at in it; for a new, empty file ("New" → Word in
 * Documents) what it should become; else the composer's own.
 */
export function besideFilePlaceholder<T extends string | null | undefined>(
    t: (key: string, fallback: string) => string, sideFile: Pick<SideFileState, 'file'> | null | undefined, pointed: boolean, own: T,
): string | T {
    if (pointed) return t('chat_file_steps.placeholder_pointed', 'What do you want to know or change about this?');
    if (sideFile?.file?.fresh) return t('chat_file_steps.placeholder_new_file', 'Say what this file should become...');
    return own;
}

/** A message being sent again: what it kept of its selection (`fileSelection`, live or stored). */
export interface ResentMessage { fileSelection?: unknown; [key: string]: unknown }

/** The selection a resent message was sent with, or null. */
function resentSelection(resent: ResentMessage): FileSelection | null {
    const kept = resent.fileSelection as { name?: unknown; version?: unknown; items?: unknown; roles?: unknown; selected?: unknown; pageCount?: unknown } | null | undefined;
    if (!kept || typeof kept.name !== 'string' || !kept.name || typeof kept.version !== 'number' || kept.version < 1) return null;
    const items = storedItems(kept);
    const pageCount = typeof kept.pageCount === 'number' ? { pageCount: kept.pageCount } : {};
    return items.length ? { name: kept.name, version: kept.version, items, ...pageCount } : null;
}

/** What this turn sends: the resent message's own selection, else what is selected in the panel. */
const selectionOf = (sideFile: SideFileState | null | undefined, resent: ResentMessage | null | undefined): FileSelection | null => (
    resent ? resentSelection(resent) : sideFile?.selection ?? null
);

/** The `fileSelection` a turn carries, or nothing. */
export function fileSelectionPayload(sideFile: SideFileState | null | undefined, resent: ResentMessage | null = null): { fileSelection?: SelectionPayload } {
    const payload = selectionPayload(selectionOf(sideFile, resent));
    return payload ? { fileSelection: payload } : {};
}

/** The selection as the sent message keeps it: its items as they were (their chips, a resend), and the roles. */
export function fileSelectionExtras(sideFile: SideFileState | null | undefined, resent: ResentMessage | null = null): Record<string, unknown> {
    const selection = selectionOf(sideFile, resent);
    const payload = selectionPayload(selection);
    if (!payload || !selection) return {};
    const roles = Object.fromEntries(selection.items.map((i) => [i.ref, i.role]));
    const selected = selection.items.map(({ box: _box, ...kept }) => kept);
    return { fileSelection: { ...payload, roles, selected } };
}

/** The newest file card's name and version, as one comparable string ('' when there is none). */
const signatureOf = (messages: readonly unknown[]): string => {
    const latest = latestCardVersion(messages);
    return latest ? `${latest.name.toLowerCase()}#${latest.version}` : '';
};

/** Whether `latest` is a version of the line the file `name` belongs to (under another name). */
function sameLine(messages: readonly unknown[], name: string, latest: FileVersion): boolean {
    return fileVersionsOf(messages, name).some((v) => v.key === latest.key) || fileVersionsOf(messages, latest.name).some((v) => v.name.toLowerCase() === name.toLowerCase());
}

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
        // The shown file got a new name with this version (a new file named on its first change): the panel follows it.
        else if (shown && sameLine(messages, shown.name, latest)) sideFile.open({ name: latest.name, arrived: latest.version });
        else if (!shown && !otherPanelOpen) sideFile.open({ name: latest.name, arrived: latest.version });
    });
}

/**
 * The file panel in the direct chat on screen: it follows new versions and closes when another chat opens; coming
 * back to a chat shows what it had open beside it (a file, or `document`: the Bee Flow document panel).
 */
export function useSideFileInChat({ directChatMode, chat, messages, sideFile, others, document, onScreen = true, onChatGone }: {
    directChatMode: boolean;
    /** A chat went with its untouched new file (its id): the chat list is read again, and it is current no more. */
    onChatGone?: (chatId: string) => void;
    /** The chat is what the page shows: a new, empty file left for another page (Documents) counts as left too. */
    onScreen?: boolean;
    chat: { id?: string | null } | null | undefined;
    messages: readonly unknown[];
    sideFile: SideFileState;
    /** The other occupants of the side slot (any truthy one: it is taken). */
    others: readonly unknown[];
    document?: { id: string | null; open: (id: string) => void };
}): void {
    const chatId = directChatMode ? chat?.id ?? null : null;
    useCloseDocumentOnChatSwitch(chatId, !!(sideFile.file || sideFile.selection), sideFile.close);
    const sideTaken = () => others.some(Boolean) || !!handedFileOpen(chatId) || !!documentParkedForChat(chatId);
    useChatPanelMemory({ chatId, messages, sideFile, document, sideTaken });
    useDocumentChat(chatId, messages.length > 0, document);
    useFollowFileVersions(chatId, messages, sideFile, others.some(Boolean));
    const onFresh = useLeaveUntouched(onScreen ? chatId : null, messages, onChatGone);
    useHandedFileOpen(chatId, messages.length > 0, sideFile, onFresh);
}

/** A phone: a file panel there covers the whole screen, the composer included. */
const phoneWidth = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;

/**
 * A file another page asked to show beside this chat ("Ask Bee" in Documents): opened once the chat is on screen with
 * its messages (the panel finds the file's versions in them). Until then it stays parked, so a chat id that comes and
 * goes while the chat loads does not lose it. On a phone it is not opened: the panel would cover the chat and the
 * place to type, so the chat shows with its composer and the file as its card (Open shows it).
 */
function useHandedFileOpen(chatId: string | null, loaded: boolean, sideFile: SideFileState, onFresh: (fresh: Fresh) => void): void {
    const open = useEffectEvent(() => {
        if (!loaded || !handedFileOpen(chatId)) return;
        const handed = takeFileOpen(chatId);
        if (!handed) return;
        // A new, empty file: the person says what it should become, so the composer keeps the focus.
        if (!phoneWidth()) sideFile.open({ name: handed.name, version: handed.version, ...(handed.fresh ? { fresh: handed.fresh, quiet: true } : {}) });
        if (handed.fresh && chatId) {
            onFresh({ chatId, documentId: handed.fresh.documentId });
            // The chat has only just opened: its box may be drawn a moment later.
            focusChatBox();
        }
    });
    useEffect(() => { open(); }, [chatId, loaded]);
    // A file of the chat already on screen ("Ask Bee" about a file of the chat open behind Documents): no chat switch
    // follows, so the park itself opens it.
    useEffect(() => onFileOpenParked(() => open()), []);
}

interface Fresh { chatId: string; documentId: string }

/**
 * A new, empty file's chat left without a message of its person: the untouched file goes, with that chat
 * (usecases/files/libraryBlankFile.mts on the server, which also catches a tab closed meanwhile at the next new file).
 */
function useLeaveUntouched(chatId: string | null, messages: readonly unknown[], onGone?: (chatId: string) => void): (fresh: Fresh) => void {
    const fresh = useRef<(Fresh & { spoke: boolean }) | null>(null);
    const spoke = messages.some((m) => (m as { role?: unknown })?.role === 'user');
    const abandon = useAbandonNewFileMutation().mutate;
    const gone = useEffectEvent((id: string) => onGone?.(id));
    useEffect(() => {
        if (spoke && fresh.current?.chatId === chatId) fresh.current.spoke = true;
    }, [chatId, spoke]);
    useEffect(() => {
        const left = fresh.current;
        if (!left || left.chatId === chatId) return;
        fresh.current = null;
        // A failed call leaves it to the server, which removes it at the next new file.
        if (!left.spoke) abandon(left.documentId, { onSuccess: () => gone(left.chatId) });
    }, [chatId, abandon]);
    return useCallback((next: Fresh) => { fresh.current = { ...next, spoke: false }; }, []);
}
