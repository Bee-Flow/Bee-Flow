// A file or a picture from one of the person's chats as a row of the overview: the shared file row with the chat's
// own versions (fileTimeline), where it came from as plain text ("From chat ‘…’"; the way into that chat is the one
// "Edit"), the columns, Download of the newest and a menu (Open, Edit, Download). A library copy the chat
// made of the file sits inside its row ("Also as a Bee Flow text") instead of being a row of its own.
import { useMemo } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import FileVersionRow from '@/components/files/FileVersionRow';
import { fileWhen, newestVersion, rowDownloadUrl } from '@/components/chat/sources/fileRowParts';
import { LineLinks, timelineOf } from '@/components/chat/sources/fileTimeline';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { Menu, type MenuItem } from '@/ui/Menu';
import { Download, FolderInput, FolderTree, Pencil, Share2, SquareArrowOutUpRight, TextCursorInput } from 'lucide-react';
import type { ChatFileToSave } from '@/components/files/useSaveChatFile';
import type { LibraryRow } from '../documentQueries';
import type { ChatItem, PictureItem } from './chatItems';
import { kindOfFamily } from './families';
import type { OverviewItem } from './overviewItems';
import { BOX_SLOT, CELL, COLUMNS, UnderName } from './rowParts';
import { alsoAsLabel, fileKindLabel } from './overviewWords';

/** What a chat row can do, besides opening: Edit (in its chat), open another file of its chat, open its library copy. */
export interface ChatRowActs {
    onOpenFile: (item: ChatItem | PictureItem, version: number | null) => void;
    onAskBee: (item: ChatItem | PictureItem, version: number | null) => void;
    onOpenName: (item: ChatItem, name: string) => void;
    onOpenRow: (row: LibraryRow) => void;
    /** "Save to the project" for a project chat's file: every version kept in the project's Library. */
    onSave: (file: ChatFileToSave) => Promise<boolean>;
    /** Move to a folder, rename or share: the file is kept in Documents first (quietly), then that is done to it. */
    onKept?: (item: ChatItem, act: 'file' | 'rename' | 'share') => void;
    /** The library copy of a chat file, by the file row's item id. */
    copies: ReadonlyMap<string, LibraryRow>;
    /** The room of the library rows' select box, so every name starts at the same place. */
    boxRoom?: boolean;
}

// "Made from …" and "Also as a Bee Flow text" side by side on the line under the name, each cut where they do not fit.
const DETAILS = cx('flex min-w-0 items-center gap-x-3 text-[var(--ui-text-muted)] [&>*]:min-w-0 [&>*]:truncate', TEXT_XS);

const BOX_ROOM = <span className={BOX_SLOT} aria-hidden="true" />;

const LINK = cx('relative z-10 max-w-full truncate rounded-sm text-left underline-offset-2 hover:text-[var(--ui-text)] hover:underline', FOCUS_RING);

/** The words of a chat file's row: its type, when, where it lives and the chat it came from. */
export function chatRowWords(item: ChatItem | PictureItem, t: TranslateFn, locale: string) {
    return {
        kind: item.source === 'picture' ? t('documents_overview.kind.picture', 'Picture') : fileKindLabel(item.family, t),
        when: fileWhen(item.updatedAt ?? undefined, t, locale),
        where: item.conversation.projectId ? t('documents_overview.where.project', 'In a project') : t('documents_overview.where.private', 'Private'),
        origin: t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title: item.conversation.title || t('documents_overview.origin.untitled_chat', 'Untitled chat') }),
    };
}

function useWords(item: ChatItem | PictureItem) {
    const { t, locale } = useTranslation();
    return chatRowWords(item, t, locale);
}

function Columns({ words }: { words: ReturnType<typeof useWords> }) {
    return (
        <span className={COLUMNS}>
            <span className={CELL}>{words.where}</span>
            <span className={CELL}>{words.when}</span>
        </span>
    );
}

export function RowMenu({ name, items }: { name: string; items: MenuItem[] }) {
    const { t } = useTranslation();
    return (
        <span data-row-menu className="relative z-10 shrink-0">
            <Menu items={items} label={t('documents_overview.row.more', 'More actions for {name}', { name })} />
        </span>
    );
}

/**
 * What a chat file is filed with: in a project chat "Save to the project"; elsewhere the library's own file actions
 * (move to a folder, rename, share), done on the file once it is kept, as on any row of Documents.
 */
function fileItems(item: ChatItem, acts: ChatRowActs, t: ReturnType<typeof useTranslation>['t']): MenuItem[] {
    const projectId = item.conversation.projectId || null;
    if (projectId || !acts.onKept) {
        return [{
            id: 'save', icon: FolderInput,
            label: projectId ? t('documents_overview.save_to_project', 'Save to the project') : t('documents_overview.save', 'Save to Documents'),
            onSelect: () => { void acts.onSave({ conversationId: item.conversation.id, name: item.name, projectId }); },
        }];
    }
    const kept = acts.onKept;
    return [
        { id: 'file', icon: FolderTree, label: t('documents_overview.menu.move_folder', 'Move to a folder…'), onSelect: () => kept(item, 'file') },
        { id: 'rename', icon: TextCursorInput, label: t('doc_redesign.menu.rename', 'Rename'), onSelect: () => kept(item, 'rename') },
        { id: 'share', icon: Share2, label: t('doc_redesign.bar.share', 'Share'), onSelect: () => kept(item, 'share') },
    ];
}

/** A chat file's or picture's menu: Open, Edit (a new chat with it beside it), and for a file the filing actions and Download of the newest. */
export function useChatRowMenu(item: ChatItem | PictureItem, acts: ChatRowActs): MenuItem[] {
    const { t } = useTranslation();
    const common: MenuItem[] = [
        { id: 'open', label: t('project_frame.row.open', 'Open'), icon: SquareArrowOutUpRight, onSelect: () => acts.onOpenFile(item, null) },
        { id: 'edit', label: t('documents_overview.edit', 'Edit'), icon: Pencil, onSelect: () => acts.onAskBee(item, null) },
    ];
    if (item.source === 'picture') return common;
    const newest = newestVersion(item.file);
    const href = rowDownloadUrl(item.file);
    return [
        ...common,
        ...fileItems(item, acts, t),
        ...(href ? [{ id: 'download', label: newest ? t('documents_overview.menu.download_version', 'Download version {version}', { version: newest.version }) : t('chat_file_viewer.download', 'Download'), icon: Download, onSelect: () => { window.open(href, '_blank', 'noopener'); } }] : []),
    ];
}

function FileRowView({ item, acts, query }: { item: ChatItem; acts: ChatRowActs; query: string }) {
    const { t, locale } = useTranslation();
    const words = useWords(item);
    const versions = useMemo(() => timelineOf(item.file, t, locale), [item.file, t, locale]);
    const newest = newestVersion(item.file);
    const href = rowDownloadUrl(item.file);
    const downloadLabel = newest
        ? t('chat_sources.download_version', 'Download version {version} of {name}', { version: newest.version, name: item.name })
        : t('chat_sources.download', 'Download {name}', { name: item.name });
    const copy = acts.copies.get(item.id);
    const menu = useChatRowMenu(item, acts);
    const details = (item.file.madeFrom || copy) ? (
        <div className={DETAILS}>
            {item.file.madeFrom && <LineLinks row={{ ...item.file, derived: [] }} onOpenName={(name) => acts.onOpenName(item, name)} />}
            {copy && <button type="button" className={LINK} onClick={() => acts.onOpenRow(copy)}>{alsoAsLabel(copy.docType, t)}</button>}
        </div>
    ) : null;
    return (
        <FileVersionRow id={item.id} name={item.name} kind={kindOfFamily(item.family)} inked badgeUnderName calm query={query} versions={versions}
            testId={`chat-row-${item.file.id}`} details={details} leading={acts.boxRoom ? BOX_ROOM : null}
            footer={item.file.derived.length ? <LineLinks row={item.file} onOpenName={(name) => acts.onOpenName(item, name)} from={false} /> : null}
            onOpen={(line) => acts.onOpenFile(item, line ? line.version : null)}
            download={href ? { href, fileName: item.name, label: downloadLabel } : null} downloadOnHover
            origin={<UnderName narrow={words.when} wide={words.origin} />}
            trailing={<><Columns words={words} /><RowMenu name={item.name} items={menu} /></>} />
    );
}

function PictureRowView({ item, acts, query }: { item: PictureItem; acts: ChatRowActs; query: string }) {
    const { t } = useTranslation();
    const words = useWords(item);
    const menu = useChatRowMenu(item, acts);
    return (
        <FileVersionRow id={item.id} name={item.name} kind="image" inked badgeUnderName calm query={query} versions={[]} testId={`picture-row-${item.id}`} leading={acts.boxRoom ? BOX_ROOM : null}
            onOpen={() => acts.onOpenFile(item, null)}
            download={{ href: item.picture.src, fileName: item.name, label: t('chat_sources.download', 'Download {name}', { name: item.name }) }} downloadOnHover
            origin={<UnderName narrow={words.when} wide={words.origin} />}
            trailing={<><Columns words={words} /><RowMenu name={item.name} items={menu} /></>} />
    );
}

export default function ChatRow({ item, acts, query }: { item: OverviewItem & (ChatItem | PictureItem); acts: ChatRowActs; query: string }) {
    return item.source === 'chat' ? <FileRowView item={item} acts={acts} query={query} /> : <PictureRowView item={item} acts={acts} query={query} />;
}
