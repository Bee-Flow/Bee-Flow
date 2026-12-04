// What a chat had open beside it (a file, at a version, or a Bee Flow document), kept per chat for this browser tab
// (sessionStorage), so coming back to a chat from the history shows it again. Closing the panel forgets it; another
// chat's panel is that chat's own. On a phone a file is not reopened: the panel would cover the place to type.
import { useEffect, useEffectEvent, useRef } from 'react';
import type { SideFileState, SideFileTarget } from './useSideFileState';
import { logger } from '../utils/logger';

const KEY = 'beeflow:chat-panels';
/** Chats remembered at most; the oldest go first. */
const MAX_CHATS = 50;

type ChatPanel = { file: { name: string; version: number | null; picture?: string } } | { document: string };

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

/** Keep what the chat has open now (null: nothing, forget it). */
function keepChatPanel(chatId: string, panel: ChatPanel | null): void {
    const kept = read();
    delete kept[chatId];
    if (panel) kept[chatId] = panel;
    write(kept);
}

/** The panel as kept: a file by its name and version (a file still in the composer is not kept), or a document. */
function panelOf(file: SideFileTarget | null, documentId: string | null): ChatPanel | null {
    if (file && !file.local) return { file: { name: file.name, version: file.version, ...(file.picture ? { picture: file.picture } : {}) } };
    return documentId ? { document: documentId } : null;
}

const phoneWidth = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;

/**
 * Remembers the panel of the chat on screen and, when a chat opens again (once its messages are there), reopens
 * what it had. `document`: the Bee Flow document panel beside the chat, when the hub has one.
 */
export function useChatPanelMemory({ chatId, loaded, sideFile, document }: {
    chatId: string | null;
    loaded: boolean;
    sideFile: SideFileState;
    document?: { id: string | null; open: (id: string) => void };
}): void {
    const last = useRef<string | null>(null);
    const pending = useRef<ChatPanel | null>(null);
    const file = sideFile.file;
    const documentId = document?.id ?? null;
    const signature = JSON.stringify(panelOf(file, documentId));
    const reopen = useEffectEvent((panel: ChatPanel) => {
        if ('document' in panel) document?.open(panel.document);
        else if (!phoneWidth()) sideFile.open({ ...panel.file, quiet: true });
    });
    const keep = useEffectEvent((id: string) => keepChatPanel(id, panelOf(file, documentId)));
    useEffect(() => {
        if (!chatId) { last.current = null; return; }
        if (last.current !== chatId) {
            last.current = chatId;
            pending.current = recallChatPanel(chatId);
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
