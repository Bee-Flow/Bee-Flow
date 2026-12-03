// Which file the overview shows on the right, in the chat's own file panel (the panel's state is the chat's,
// useSideFileState): a file from a chat, a file in the library, or a picture from a chat (a picture in the library is
// a library file), or a Bee Flow document read-only. A picture and a document show in the same frame as a file.
import { useCallback, useState } from 'react';
import useSideFileState from '@/AgentHub/useSideFileState';
import type { ChatItem, PictureItem } from './chatItems';
import type { LibraryItem } from './overviewItems';

export type Viewed =
    | { kind: 'chat'; item: ChatItem }
    | { kind: 'library'; item: LibraryItem }
    | { kind: 'picture'; item: PictureItem | ChatItem }
    /** A Bee Flow document (a text, a designed document, a presentation, a spreadsheet), read-only. */
    | { kind: 'document'; item: LibraryItem };

const noop = () => undefined;

export function useFileViewer() {
    const side = useSideFileState(noop);
    const [viewed, setViewed] = useState<Viewed | null>(null);
    const openChat = useCallback((item: ChatItem, version: number | null) => {
        setViewed({ kind: 'chat', item });
        side.open({ name: item.name, version });
    }, [side]);
    const openLibrary = useCallback((item: LibraryItem, version: number | null) => {
        setViewed({ kind: 'library', item });
        side.open({ name: item.name, version });
    }, [side]);
    /** A picture from a chat: one it made, or one uploaded in it (with its versions). */
    const openPicture = useCallback((item: PictureItem | ChatItem, version: number | null = null) => {
        setViewed({ kind: 'picture', item });
        side.open({ name: item.name, version });
    }, [side]);
    const openDocument = useCallback((item: LibraryItem) => {
        setViewed({ kind: 'document', item });
        side.open({ name: item.name, version: null });
    }, [side]);
    return { side, viewed: side.file && viewed ? viewed : null, openChat, openLibrary, openPicture, openDocument };
}

export type FileViewer = ReturnType<typeof useFileViewer>;
