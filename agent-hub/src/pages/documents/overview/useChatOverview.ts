// The files of the person's chats in the overview: read where they belong (All, Mine, In projects for a project
// chat; not in Shared with me, a folder, a category or the archive), narrowed by the type, the search and the period
// like the library rows, counted per type chip, and the library copies a chat made of a file (the text beside a
// Word file it built) folded into that file's row. Opening one shows it in the chat's own file panel here. "Edit",
// "Move to a folder", "Rename" and "Share" first keep a file in the library, quietly (keepChatFile.ts), then do what
// they do on that library file: "Edit" starts a new regular chat with it beside it. A picture's "Edit" goes to its chat.
import { useCallback, useMemo } from 'react';
import type { LibraryRow } from '../documentQueries';
import { askBeeAboutChatPicture, askBeeAboutLibraryFile } from './askBee';
import { keepChatFile } from './keepChatFile';
import { useSaveChatFile } from '@/components/files/useSaveChatFile';
import type { FileViewer } from './useFileViewer';
import { chatItemsOf, storedKeyOf, type ChatItem, type PictureItem } from './chatItems';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import { inPeriod } from './rowGroups';
import { useChatFiles } from './useChatFiles';
import type { OverviewFilters } from './useOverviewFilters';
import type { Where } from './PlacesNav';

type FileItem = ChatItem | PictureItem;

/** Whether chat files belong in this place at all. */
const shownIn = (where: Where, category: string): boolean => !where.archived && where.folderId === undefined && !category && where.place !== 'shared';

function matchesFilters(item: FileItem, where: Where, f: OverviewFilters): boolean {
    if (where.place === 'projects' && !item.conversation.projectId) return false;
    if (f.family && item.family !== f.family) return false;
    if (f.search && !item.name.toLowerCase().includes(f.search.toLowerCase())) return false;
    return inPeriod(item, f.period);
}

/** A name without its extension, for comparing a file with the copy a chat made of it ("Uren.xlsx", "Uren"). */
const baseName = (name: string): string => {
    const dot = name.lastIndexOf('.');
    return (dot > 0 ? name.slice(0, dot) : name).trim().toLowerCase();
};

/**
 * The library copy of each chat file: the one its card names (a build's copy), or one linked to its conversation
 * (`copyOf: conversation:<id>`, the sheet an uploaded workbook was imported as) under the file's own name.
 */
function copiesOf(all: readonly FileItem[], libraryRows: readonly LibraryRow[]): Map<string, LibraryRow> {
    const byId = new Map(libraryRows.map((r) => [r.id, r]));
    const linked = libraryRows.filter((r) => r.copyOf?.startsWith('conversation:') && r.docType !== 'file');
    const out = new Map<string, LibraryRow>();
    for (const item of all) {
        if (item.source !== 'chat') continue;
        const named = item.file.documentId ? byId.get(item.file.documentId) : undefined;
        const copy = named ?? linked.find((r) => r.copyOf === `conversation:${item.conversation.id}` && baseName(r.name) === baseName(item.name));
        if (copy) out.set(item.id, copy);
    }
    return out;
}

/** What the library does with one of its rows, for a chat file once it is kept (the overview's row acts). */
export interface KeptActs { file?: (row: LibraryRow) => void; rename?: (row: LibraryRow) => void; share?: (row: LibraryRow) => void }

/** The library's move, rename and share, held steady for the chat rows. */
export function useKeptActs({ file, rename, share }: KeptActs): KeptActs {
    return useMemo(() => ({ file, rename, share }), [file, rename, share]);
}

/**
 * The chat files that are a Documents file already (saved from that chat: the file's origin names the conversation
 * and the chat's file line), by item id: the library row stands for them, so they are no rows of their own.
 */
export function keptInDocuments(all: readonly FileItem[], libraryRows: readonly LibraryRow[]): Set<string> {
    const lines = new Set(libraryRows.flatMap((r) => {
        const origin = r.file?.origin;
        return origin?.kind === 'conversation' && origin.conversationId && origin.line ? [`${origin.conversationId}\n${origin.line.toLowerCase()}`] : [];
    }));
    const kept = new Set<string>();
    if (!lines.size) return kept;
    for (const item of all) {
        if (item.source !== 'chat') continue;
        const names = [item.name, ...item.file.versions.map((v) => v.name)];
        if (names.some((n) => lines.has(`${item.conversation.id}\n${n.toLowerCase()}`))) kept.add(item.id);
    }
    return kept;
}

export function useChatOverview(where: Where, f: OverviewFilters, libraryRows: readonly LibraryRow[], viewer: FileViewer, kept: KeptActs = {}) {
    const shown = shownIn(where, f.category);
    const chats = useChatFiles(shown);
    const all = useMemo(() => chatItemsOf(chats.conversations), [chats.conversations]);
    // The library copy of each built file, by the file row's item; those rows are not listed on their own. Only where
    // the chat files are listed: elsewhere (the archive, a folder) no chat row stands for the copy, and the list read
    // on an earlier visit to All is still cached.
    const copies = useMemo(() => (shown ? copiesOf(all, libraryRows) : new Map<string, LibraryRow>()), [shown, all, libraryRows]);
    const folded = useMemo(() => new Set([...copies.values()].map((r) => r.id)), [copies]);
    // A chat file saved to Documents is the library's row from then on, by the line it came from (not by its name).
    const saved = useMemo(() => keptInDocuments(all, libraryRows), [all, libraryRows]);
    const items = useMemo(() => (shown ? all.filter((item) => !saved.has(item.id) && matchesFilters(item, where, f)) : []), [shown, all, saved, where, f]);
    const save = useSaveChatFile();
    const open = useCallback((item: FileItem, version: number | null) => {
        if (item.source === 'picture' || item.family === 'image') { viewer.openPicture(item, version); return; }
        // Every file opens on the right; one without a preview says so there, with its Download.
        viewer.openChat(item, version);
    }, [viewer]);
    const openName = useCallback((from: ChatItem, name: string) => {
        const lower = name.toLowerCase();
        const target = all.find((i): i is ChatItem => i.source === 'chat' && i.conversation.id === from.conversation.id
            && (i.name.toLowerCase() === lower || i.file.versions.some((v) => v.name.toLowerCase() === lower)));
        if (target) open(target, null);
    }, [all, open]);
    const { t } = useTranslation();
    const fail = useCallback((e: unknown) => { toast.error(libraryFileErrorText(t, e)); }, [t]);
    const ask = useCallback((item: FileItem, version: number | null) => {
        const asked = item.source === 'picture' || item.family === 'image'
            ? askBeeAboutChatPicture(item.conversation, item.name, storedKeyOf(item, version))
            : editChatFile(item);
        asked.catch(fail);
    }, [fail]);
    const onKept = useCallback((item: ChatItem, act: keyof KeptActs) => {
        const then = kept[act];
        if (then) keepChatFile(item).then(then, fail);
    }, [kept, fail]);
    return {
        shown, chats, items, copies, folded,
        acts: { onOpenFile: open, onAskBee: ask, onOpenName: openName, onSave: save, onKept, copies },
    };
}

export type ChatOverview = ReturnType<typeof useChatOverview>;

/** "Edit" on a file from a chat: always a new regular chat with the file beside it, never its old chat with all its history. */
export async function editChatFile(item: ChatItem): Promise<void> {
    const row = await keepChatFile(item);
    await askBeeAboutLibraryFile(row.id, row.name);
}
