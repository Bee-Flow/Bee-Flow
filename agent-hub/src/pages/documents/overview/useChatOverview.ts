// The files of the person's chats in the overview: read where they belong (All, Mine, In projects for a project
// chat; not in Shared with me, a folder, a category or the archive), narrowed by the type, the search and the period
// like the library rows, counted per type chip, and the library copies a chat made of a file (the text beside a
// Word file it built) folded into that file's row. Opening one shows it in the chat's own file panel here; "Ask Bee"
// goes to its chat.
import { useCallback, useMemo, useState } from 'react';
import useSideFileState from '@/AgentHub/useSideFileState';
import { rowDownloadUrl } from '@/components/chat/sources/fileRowParts';
import type { LibraryRow } from '../documentQueries';
import { askBee } from './askBee';
import { chatItemsOf, type ChatItem, type PictureItem } from './chatItems';
import type { Family } from './families';
import { inPeriod } from './rowGroups';
import { useChatFiles } from './useChatFiles';
import type { OverviewFilters } from './useOverviewFilters';
import type { Where } from './PlacesNav';

type FileItem = ChatItem | PictureItem;

const noop = () => undefined;

/** Whether chat files belong in this place at all. */
const shownIn = (where: Where, category: string): boolean => !where.archived && where.folderId === undefined && !category && where.place !== 'shared';

function matchesFilters(item: FileItem, where: Where, f: OverviewFilters): boolean {
    if (where.place === 'projects' && !item.conversation.projectId) return false;
    if (f.family && item.family !== f.family) return false;
    if (f.search && !item.name.toLowerCase().includes(f.search.toLowerCase())) return false;
    return inPeriod(item, f.period);
}

/** Per family, how many chat files this place holds (the search and the period aside, as the library's counts). */
function countsOf(items: readonly FileItem[], where: Where): Partial<Record<Family | 'all', number>> {
    const counts: Partial<Record<Family | 'all', number>> = {};
    for (const item of items) {
        if (where.place === 'projects' && !item.conversation.projectId) continue;
        counts[item.family] = (counts[item.family] ?? 0) + 1;
        counts.all = (counts.all ?? 0) + 1;
    }
    return counts;
}

export function useChatOverview(where: Where, f: OverviewFilters, libraryRows: readonly LibraryRow[]) {
    const shown = shownIn(where, f.category);
    const chats = useChatFiles(shown);
    const all = useMemo(() => chatItemsOf(chats.conversations), [chats.conversations]);
    // The library copy of each built file, by the file row's item; those rows are not listed on their own.
    const copies = useMemo(() => {
        const byId = new Map(libraryRows.map((r) => [r.id, r]));
        const out = new Map<string, LibraryRow>();
        for (const item of all) {
            const copy = item.source === 'chat' && item.file.documentId ? byId.get(item.file.documentId) : undefined;
            if (copy) out.set(item.id, copy);
        }
        return out;
    }, [all, libraryRows]);
    const folded = useMemo(() => new Set([...copies.values()].map((r) => r.id)), [copies]);
    const items = useMemo(() => (shown ? all.filter((item) => matchesFilters(item, where, f)) : []), [shown, all, where, f]);
    const counts = useMemo(() => (shown ? countsOf(all, where) : {}), [shown, all, where]);
    const side = useSideFileState(noop);
    const [viewing, setViewing] = useState<ChatItem | null>(null);
    const [picture, setPicture] = useState<PictureItem | null>(null);
    const open = useCallback((item: FileItem, version: number | null) => {
        if (item.source === 'picture') { setPicture(item); return; }
        if (!item.file.previewable) {
            const href = rowDownloadUrl(item.file);
            if (href) window.open(href, '_blank', 'noopener');
            return;
        }
        setViewing(item);
        side.open({ name: item.name, version });
    }, [side]);
    const openName = useCallback((from: ChatItem, name: string) => {
        const lower = name.toLowerCase();
        const target = all.find((i): i is ChatItem => i.source === 'chat' && i.conversation.id === from.conversation.id
            && (i.name.toLowerCase() === lower || i.file.versions.some((v) => v.name.toLowerCase() === lower)));
        if (target) open(target, null);
    }, [all, open]);
    const ask = useCallback((item: FileItem, version: number | null) => {
        const { id, kind, agentId } = item.conversation;
        void askBee({ name: item.name, version, conversation: { id, kind, agentId } });
    }, []);
    return {
        shown, chats, items, counts, copies, folded, side, picture, setPicture,
        viewing: side.file && viewing ? viewing : null,
        acts: { onOpenFile: open, onAskBee: ask, onOpenName: openName, copies },
    };
}

export type ChatOverview = ReturnType<typeof useChatOverview>;
