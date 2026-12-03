import { useState } from 'react';
import { FolderOpen, ListTree, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Menu, type MenuItem } from '@/ui/Menu';
import { statusWord } from './sourceWords';
import { FileKindMark } from '@/components/files/fileParts';
import { openRow } from './fileRowParts';
import { pictureName } from './ImageTiles';
import PictureViewer, { showPictureBeside } from './PictureViewer';
import { fileCount, type ChatFileList, type ChatFileRow, type ChatImageItem } from './chatFileList';
import type { ChatSourceItem } from './chatSources';

export interface SourcesMenuProps {
    files: ChatFileList;
    /** What the chat draws on besides its files (the project it uses), listed after them. */
    others?: readonly ChatSourceItem[];
    /** Open the Files overview, at one file when given (or another source by its name). */
    onOpen: (name?: string) => void;
    /** Add another file (the composer's file picker); no row without it. */
    onAdd?: (() => void) | null;
}

/** The most recent files the menu lists; the rest are one "Show all" away. */
const RECENT = 5;

type Recent = { row: ChatFileRow; last: number } | { image: ChatImageItem; at: number; last: number };

/** The files and pictures that changed last, newest first. */
function recentOf(files: ChatFileList): Recent[] {
    const all: Recent[] = [...files.rows.map((row) => ({ row, last: row.last })), ...files.images.map((image, at) => ({ image, at, last: image.last }))];
    return all.map((r, i) => ({ r, i })).sort((a, b) => b.r.last - a.r.last || b.i - a.i).slice(0, RECENT).map(({ r }) => r);
}

/** "Files (4)", or "Files and sources (5)" when something besides files is in it. */
function filesButtonLabel(files: ChatFileList, others: readonly ChatSourceItem[], t: TranslateFn): string {
    const count = fileCount(files) + others.length;
    return others.length > 0
        ? t('chat_sources.button_files_sources', 'Files and sources ({count})', { count })
        : t('chat_sources.button_files', 'Files ({count})', { count });
}

function rowItem(row: ChatFileRow, t: TranslateFn, onOpen: (name: string) => void): MenuItem {
    return {
        id: `file-${row.id}`,
        label: row.status === 'ready' ? row.name : `${row.name} · ${statusWord(t, row.status)}`,
        leading: <FileKindMark kind={row.kind} small />,
        ...(row.versions.length > 1 ? { hint: t('chat_sources.versions', '{count} versions', { count: row.versions.length }) } : {}),
        // Beside the chat when the panel can show it; otherwise the overview, at that file.
        onSelect: () => { if (!row.previewable || !openRow(row)) onOpen(row.name); },
    };
}

/**
 * The chat's files at the top right: the five most recent ones (a file and its versions are one row, a click shows
 * the newest on the right), what else the chat draws on, "Show all" (the overview) and "Add a file".
 */
export default function SourcesMenu({ files, others = [], onOpen, onAdd = null }: SourcesMenuProps) {
    const { t } = useTranslation();
    const [picture, setPicture] = useState<number | null>(null);
    if (fileCount(files) + others.length === 0) return null;
    const items: MenuItem[] = [
        ...recentOf(files).map((r): MenuItem => {
            if ('row' in r) return rowItem(r.row, t, onOpen);
            const name = pictureName(r.image, r.at, t);
            return { id: `picture-${r.image.id}`, label: name, leading: <img src={r.image.src} alt="" className="size-5 shrink-0 rounded-sm object-cover" />, onSelect: () => { if (!showPictureBeside(r.image, name)) setPicture(r.at); } };
        }),
        ...others.map((s) => ({ id: `source-${s.key}`, label: s.name, icon: FolderOpen, onSelect: () => onOpen(s.name) })),
        { id: 'all', label: t('chat_sources.show_all', 'Show all'), icon: ListTree, onSelect: () => onOpen() },
        ...(onAdd ? [{ id: 'add', label: t('chat_state.sources_add', 'Add a file'), icon: Plus, onSelect: onAdd }] : []),
    ];
    return (
        <span data-testid="chat-sources-menu">
            <Menu button={{ variant: 'secondary', size: 'sm' }} label={filesButtonLabel(files, others, t)} items={items} />
            <PictureViewer images={files.images} at={picture} onAt={setPicture} />
        </span>
    );
}
