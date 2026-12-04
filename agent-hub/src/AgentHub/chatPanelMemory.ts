// What a chat had open beside it (a file, at a version, or a Bee Flow document), kept per chat for this browser tab
// (sessionStorage), so coming back to a chat from the history shows it again. A panel closed there stays closed; another
// chat's panel is that chat's own. A chat this tab never showed (a new tab, the next day, another device) opens with the
// newest file of its cards beside it, unless something else holds the side. On a phone a file is not reopened: the
// panel would cover the place to type.
import { useEffect, useEffectEvent, useRef } from 'react';
import type { SideFileState, SideFileTarget } from './useSideFileState';
import { latestCardVersion } from '../components/chat/sideFile/fileVersions';
import { logger } from '../utils/logger';

const KEY = 'beeflow:chat-panels';
/** Chats remembered at most; the oldest go first. */
const MAX_CHATS = 50;

/** `none`: the chat had nothing open beside it (or the person closed it). */
type ChatPanel = { file: { name: string; version: number | null; picture?: string } } | { document: string } | { none: true };

/** A chat this tab has not kept anything for: its own newest file is shown. */
const NEWEST = 'newest';

type Kept = Record<string, ChatPanel>;

function read(): Kept {
    try {
        const raw = window.sessionStorage.getItem(KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Kept : {};
    } catch {
        return {};
    }
}

function write(kept: Kept): void {
    try {
        const ids = Object.keys(kept);
        for (const id of ids.slice(0, Math.max(0, ids.length - MAX_CHATS))) delete kept[id];
        window.sessionStorage.setItem(KEY, JSON.stringify(kept));
    } catch (err) {
        // A full or blocked storage only means the panel is not reopened.
        logger.debug('chat panel not kept', err);
    }
}

/** What the chat had open, or null. */
function recallChatPanel(chatId: string): ChatPanel | null {
    return read()[chatId] ?? null;
}

/** Keep what the chat has open now (the newest last, so the oldest go first). */
function keepChatPanel(chatId: string, panel: ChatPanel): void {
    const kept = read();
    delete kept[chatId];
    kept[chatId] = panel;
    write(kept);
}

/** The panel as kept: a file by its name and version (a file still in the composer is not kept), a document, or none. */
function panelOf(file: SideFileTarget | null, documentId: string | null): ChatPanel {
    if (file && !file.local) return { file: { name: file.name, version: file.version, ...(file.picture ? { picture: file.picture } : {}) } };
    return documentId ? { document: documentId } : { none: true };
}

const phoneWidth = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;

/**
 * Remembers the panel of the chat on screen and, when a chat opens (once its messages are there), shows what it had,
 * or for a chat this tab never showed the newest file of its cards. `document`: the Bee Flow document panel beside
 * the chat, when the hub has one. `sideTaken`: something else holds the side slot (a notebook, a webpage), or another
 * page handed this chat a file to show: then nothing is opened for it.
 */
export function useChatPanelMemory({ chatId, messages, sideFile, document, sideTaken }: {
    chatId: string | null;
    messages: readonly unknown[];
    sideFile: SideFileState;
    document?: { id: string | null; open: (id: string) => void };
    sideTaken: () => boolean;
}): void {
    const last = useRef<string | null>(null);
    const pending = useRef<ChatPanel | typeof NEWEST | null>(null);
    const loaded = messages.length > 0;
    const file = sideFile.file;
    const documentId = document?.id ?? null;
    const signature = JSON.stringify(panelOf(file, documentId));
    const reopen = useEffectEvent((panel: ChatPanel | typeof NEWEST) => {
        if (panel === NEWEST) {
            const newest = documentId || sideTaken() || phoneWidth() ? null : latestCardVersion(messages);
            if (newest) sideFile.open({ name: newest.name, version: null, quiet: true });
            // Nothing to show: what the chat has beside it now is what it keeps.
            else if (chatId) keepChatPanel(chatId, panelOf(file, documentId));
        } else if ('document' in panel) document?.open(panel.document);
        else if ('file' in panel && !phoneWidth()) sideFile.open({ ...panel.file, quiet: true });
    });
    const keep = useEffectEvent((id: string) => keepChatPanel(id, panelOf(file, documentId)));
    useEffect(() => {
        if (!chatId) { last.current = null; return; }
        if (last.current !== chatId) {
            last.current = chatId;
            pending.current = recallChatPanel(chatId) ?? NEWEST;
        }
        const wanted = pending.current;
        if (wanted) {
            if (!loaded) return;
            pending.current = null;
            reopen(wanted);
            return;
        }
        keep(chatId);
    }, [chatId, loaded, signature]);
}
