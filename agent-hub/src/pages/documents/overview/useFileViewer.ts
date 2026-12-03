// Which file the overview shows on the right: a file from a chat, or a file in the library, in the chat's own file
// panel (the panel's state is the chat's, useSideFileState); or a picture, in the chat's picture viewer.
import { useCallback, useState } from 'react';
import useSideFileState from '@/AgentHub/useSideFileState';
import type { ChatImageItem } from '@/components/chat/sources/chatFileList';
import type { ChatItem } from './chatItems';
import type { LibraryItem } from './overviewItems';

export type Viewed = { kind: 'chat'; item: ChatItem } | { kind: 'library'; item: LibraryItem };

const noop = () => undefined;

export function useFileViewer() {
    const side = useSideFileState(noop);
    const [viewed, setViewed] = useState<Viewed | null>(null);
    const [picture, setPicture] = useState<ChatImageItem | null>(null);
    const openChat = useCallback((item: ChatItem, version: number | null) => {
        setViewed({ kind: 'chat', item });
        side.open({ name: item.name, version });
    }, [side]);
    const openLibrary = useCallback((item: LibraryItem, version: number | null) => {
        setViewed({ kind: 'library', item });
        side.open({ name: item.name, version });
    }, [side]);
    /** A picture: the chat's picture viewer, from its own address. */
    const showPicture = useCallback((src: string, name: string) => {
        setPicture({ id: src, name, src, img: { url: src, filename: name }, last: 0 });
    }, []);
    return { side, viewed: side.file && viewed ? viewed : null, openChat, openLibrary, picture, showPicture, closePicture: () => setPicture(null) };
}

export type FileViewer = ReturnType<typeof useFileViewer>;
