// A chat "Edit" in Documents made for a file (fileOpenHandoff.markMadeForFile) that its person leaves without a word
// goes: another chat or another page took its place, and what stays in the chat list is only what someone said
// something in. The same idea as an untouched new file (sideFileTurn.useLeaveUntouched). A chat only counts as
// spoken in once its own messages are there (its "from Documents" line), so the chat shown before it does not count.
import { useEffect, useEffectEvent, useRef } from 'react';
import { takeMadeForFile } from '../components/chat/sideFile/fileOpenHandoff';

interface Watched { id: string; spoke: boolean }

const isUser = (m: unknown) => (m as { role?: unknown } | null)?.role === 'user';
const isIntro = (m: unknown) => !!(m as { fileOpen?: unknown } | null)?.fileOpen;

export function useDropUntouchedFileChats({ chatId, onScreen, messages, drop }: {
    chatId: string | null;
    /** The chat is what the page shows (not Documents, not another page). */
    onScreen: boolean;
    messages: readonly unknown[];
    /** Remove the chat (from the server and from the chat list). */
    drop: (id: string) => unknown;
}): void {
    const watched = useRef<Watched | null>(null);
    const shownId = onScreen ? chatId : null;
    const spoke = messages.some(isIntro) && messages.some(isUser);
    const dropLeft = useEffectEvent((id: string) => { void drop(id); });
    useEffect(() => {
        const left = watched.current;
        if (left && left.id !== shownId) {
            watched.current = null;
            if (!left.spoke) dropLeft(left.id);
        }
        if (shownId && watched.current?.id !== shownId && takeMadeForFile(shownId)) watched.current = { id: shownId, spoke: false };
    }, [shownId]);
    useEffect(() => {
        if (spoke && watched.current && watched.current.id === shownId) watched.current.spoke = true;
    }, [spoke, shownId]);
}
