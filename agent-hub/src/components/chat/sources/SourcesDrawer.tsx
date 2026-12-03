/**
 * The Files overview: every file of this chat in one place. The person's own files, the files made in the chat and
 * the pictures, each group only when it has something; one row per file with its versions behind the badge. A row
 * opens the newest version in the panel beside the chat (the overview closes), a version that version; a file the
 * panel cannot show opens in Documents or a new tab. A search appears once the list is long. Opened from the Files
 * menu or from a name in an answer's "Based on" line, at that file.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Drawer } from '@/ui/Drawer';
import { SearchField } from '@/ui/fields';
import FileRow from './FileRow';
import ImageTiles, { pictureName } from './ImageTiles';
import PictureViewer, { showPictureBeside } from './PictureViewer';
import { matches } from '@/components/files/fileParts';
import { useRowKeys } from '@/components/files/rowKeys';
import { openRow } from './fileRowParts';
import { fileCount, rowNamed, type ChatFileList, type ChatFileRow, type FileRowVersion } from './chatFileList';

export interface SourcesDrawerProps {
    open: boolean;
    onClose: () => void;
    files: ChatFileList;
    /** The file to show first (a name in an answer, a menu row the panel cannot show), or null. */
    focusName?: string | null;
    /** Add a file (the composer's file picker), offered when the chat has none. */
    onAdd?: (() => void) | null;
}

/** Above this many files and pictures the overview offers a search. */
const SEARCH_FROM = 8;

function Group({ title, children }: { title: string; children: React.ReactNode }) {
    const id = `files-group-${title.replace(/\s+/g, '-').toLowerCase()}`;
    return (
        <section aria-labelledby={id} className="flex flex-col gap-1">
            <h3 id={id} className={cx('px-2 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{title}</h3>
            {children}
        </section>
    );
}

function Overview({ files, focusName, onClose, onAdd }: Omit<SourcesDrawerProps, 'open'>) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [picture, setPicture] = useState<number | null>(null);
    const focusedRow = focusName ? rowNamed(files.rows, focusName) : null;
    const listRef = useRef<HTMLDivElement>(null);
    useRowKeys(listRef, fileCount(files) > 0);
    useEffect(() => {
        listRef.current?.querySelector('[data-focused]')?.scrollIntoView?.({ block: 'nearest' });
    }, [focusedRow]);

    const rows = files.rows.filter((r) => matches(r.name, query));
    const pictures = useMemo(() => files.images.map((item, at) => ({ item, at, name: pictureName(item, at, t) })), [files.images, t]);
    const shownPictures = pictures.filter((p) => matches(p.name, query));
    const yours = rows.filter((r) => r.group === 'yours');
    const made = rows.filter((r) => r.group === 'made');

    // Beside the chat: the overview closes first, so the panel takes the focus and gives it back to the Files button.
    const open = (row: ChatFileRow, version: FileRowVersion | null) => {
        if (!row.previewable) {
            if (openRow(row, version) && row.documentId) onClose();
            return;
        }
        onClose();
        window.setTimeout(() => openRow(row, version), 0);
    };
    // A picture beside the chat too; the overlay only where no file panel takes it.
    const openPicture = (at: number) => {
        const shown = pictures[at];
        if (shown && showPictureBeside(shown.item, shown.name)) onClose();
        else setPicture(at);
    };
    const openName = (name: string) => {
        const row = rowNamed(files.rows, name);
        if (row) open(row, null);
    };

    if (fileCount(files) === 0) {
        return (
            <div className="flex flex-col items-start gap-3">
                <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('chat_sources.empty', 'No files in this chat yet.')}</p>
                {onAdd && <Button icon={Plus} onClick={() => { onClose(); onAdd(); }}>{t('chat_state.sources_add', 'Add a file')}</Button>}
            </div>
        );
    }
    const list = (group: ChatFileRow[]) => (
        <ul className="flex flex-col">
            {group.map((row) => <FileRow key={row.id} row={row} query={query} focused={row === focusedRow} onOpen={open} onOpenName={openName} />)}
        </ul>
    );
    return (
        <div ref={listRef} className="flex flex-col gap-5" data-testid="chat-sources-drawer">
            {fileCount(files) > SEARCH_FROM && (
                <SearchField value={query} onChange={setQuery} label={t('chat_sources.search_label', 'Find a file')} placeholder={t('chat_sources.search_placeholder', 'Find a file by name')} />
            )}
            {yours.length > 0 && <Group title={t('chat_sources.group_yours', 'Your files')}>{list(yours)}</Group>}
            {made.length > 0 && <Group title={t('chat_sources.group_made', 'Made in this chat')}>{list(made)}</Group>}
            {shownPictures.length > 0 && (
                <Group title={t('chat_sources.group_images', 'Pictures')}>
                    <ImageTiles items={shownPictures} query={query} onOpen={openPicture} />
                </Group>
            )}
            {rows.length === 0 && shownPictures.length === 0 && (
                <p className={cx('px-2 text-[var(--ui-text-muted)]', TEXT_SM)} role="status">{t('chat_sources.no_match', 'No file with “{query}” in its name.', { query: query.trim() })}</p>
            )}
            <PictureViewer images={files.images} at={picture} onAt={setPicture} />
        </div>
    );
}

export default function SourcesDrawer({ open, onClose, files, focusName = null, onAdd = null }: SourcesDrawerProps) {
    const { t } = useTranslation();
    return (
        <Drawer open={open} onClose={onClose} size="wide" title={t('chat_sources.title', 'Files in this chat')} backLabel={t('chat_sources.back', 'Back to the chat')}>
            <Overview files={files} focusName={focusName} onClose={onClose} onAdd={onAdd} />
        </Drawer>
    );
}
