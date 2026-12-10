// A file open on the right, in the chat's own file panel (SideFilePanel) inside Documents: a file from a chat
// read-only (it is changed in its chat), a file in the library with its versions' own download and, for whoever may
// change it, its restore. A picture shows in the same frame (PicturePanel), fitted, with zoom. Under the bar where
// it came from as plain text, and the one "Edit": the regular chat with the file beside it, where Bee makes changes.
import type { ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { libraryFileDownloadUrl, restoreLibraryFile } from '@/api/libraryFilesApi';
import SideFilePanel, { type LibraryFileHooks } from '@/components/chat/sideFile/SideFilePanel';
import PicturePanel, { PanelFrame } from '@/components/chat/sideFile/PicturePanel';
import toast from '@/components/shared/Toast';
import DocumentPreview from './DocumentPreview';
import { editBeeFlowDocument } from './editDocument';
import { exportOf } from './rowMenu';
import { storageFileUrl } from '@/components/chat/sideFile/fileVersions';
import { resolveUrl } from '@/components/chat/MessageItem/messageItemHelpers';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { docKeys } from '../documentQueries';
import { kindOfFamily } from './families';
import type { ChatItem, PictureItem } from './chatItems';
import { libraryMessages, useLibraryFile } from './libraryFile';
import type { LibraryItem } from './overviewItems';
import type { FileViewer as Viewer, Viewed } from './useFileViewer';
import SharedWith from './SharedWith';
import { useProjectWhere } from './overviewWords';
import { ChatFilesContext } from '@/components/chat/sources/chatFilesContext';
import { chatFileList } from '@/components/chat/sources/chatFileList';

export interface FileViewerProps {
    viewer: Viewer;
    viewed: Viewed;
    /** Where a library file lives and came from ("Private · Added by you"). */
    libraryLine: (item: LibraryItem) => string;
    /** Share for a document the reader shares: its line then names the people and opens Share (null: a plain line). */
    shareOf?: (item: LibraryItem) => (() => void) | null;
    onAskBee: (viewed: Viewed, version: number | null) => void;
    /** A Bee Flow document in its editor. */
    onEdit: (item: LibraryItem) => void;
    fullScreen: boolean;
}

/** What Edit does, on hover: Bee changes the file or answers about it; for a reader a change is their own copy. */
function editHint(t: TranslateFn, readOnly: boolean): string {
    return readOnly
        ? t('documents_overview.edit_hint_read', 'Let Bee change something or ask a question about it. You may only read this file: a change becomes your own copy.')
        : t('documents_overview.edit_hint_ask', 'Let Bee change something or ask a question about it.');
}

/** Where it came from, and the one "Edit": the regular chat with this file beside it, where Bee makes the changes (none without `onEdit`). */
export function Toolbar({ line, name, title, onEdit, shared = null, actions }: {
    line: string; name: string; title: string; onEdit: (() => void) | null;
    /** A document the reader shares: the line names its people and opens Share. */
    shared?: { item: LibraryItem; open: () => void } | null;
    actions?: ReactNode;
}) {
    const { t } = useTranslation();
    return (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--ui-border)] px-4 py-2" data-testid="file-viewer-toolbar">
            {shared
                ? <span className={cx('flex min-w-0 flex-1 text-[var(--ui-text-muted)]', TEXT_SM)}><SharedWith row={shared.item.row} label={line} onShare={shared.open} side="bottom" /></span>
                : <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text-muted)]', TEXT_SM)} title={line}>{line}</span>}
            {actions}
            {onEdit && (
                <Button size="sm" variant="secondary" icon={Pencil} onClick={onEdit} title={title} aria-label={t('documents_overview.edit_named', 'Edit: {name}', { name })} data-testid="file-edit">
                    {t('documents_overview.edit', 'Edit')}
                </Button>
            )}
        </div>
    );
}

/** The toolbar's Share for a library item, when the reader shares it. */
function sharedOf(props: FileViewerProps, item: LibraryItem): { item: LibraryItem; open: () => void } | null {
    const open = props.shareOf?.(item) ?? null;
    return open ? { item, open } : null;
}

/** A library picture: its versions, each read from the library's own download. */
function LibraryPicture({ props, item, toolbar }: { props: FileViewerProps; item: LibraryItem; toolbar: ReactNode }) {
    const view = useLibraryFile(item.row.id).data;
    const versions = view ? view.versions.map((v) => v.version).sort((a, b) => a - b) : [item.row.file?.version ?? 1];
    const shown = props.viewer.side.file?.version ?? null;
    return <PicturePanel state={props.viewer.side} name={item.name} versions={versions} shown={shown} src={libraryFileDownloadUrl(item.row.id, shown)}
        toolbar={toolbar} fullScreen={props.fullScreen} />;
}

/** A chat's picture: one the chat made, or one uploaded in it, with the versions made of it. */
function ChatPicture({ props, item, toolbar }: { props: FileViewerProps; item: PictureItem | ChatItem; toolbar: ReactNode }) {
    const shown = props.viewer.side.file?.version ?? null;
    if (item.source === 'picture') {
        return <PicturePanel state={props.viewer.side} name={item.name} versions={[1]} shown={null} src={item.picture.src} toolbar={toolbar} fullScreen={props.fullScreen} />;
    }
    const lines = [...item.file.versions].reverse();
    const on = lines.find((v) => v.version === shown) ?? lines[lines.length - 1];
    const stored = on ? on.key : '';
    return <PicturePanel state={props.viewer.side} name={item.name} versions={lines.map((v) => v.version)} shown={shown}
        src={stored ? resolveUrl(storageFileUrl(stored)) : ''} toolbar={toolbar} fullScreen={props.fullScreen} />;
}

/** A Bee Flow document read-only: Edit opens a chat with it beside it (its own editor is in the row's menu). */
function DocumentPanel({ props, item }: { props: FileViewerProps; item: LibraryItem }) {
    const { t } = useTranslation();
    const exported = exportOf(item.row, t);
    const failed = () => toast.error(t('documents_overview.menu.download_failed', 'The file could not be made. Try again.'));
    const toolbar = <Toolbar line={props.libraryLine(item)} name={item.name} title={editHint(t, false)}
        onEdit={() => editBeeFlowDocument(item.row.id, () => props.onEdit(item), item.row.projectId ?? null)} shared={sharedOf(props, item)} />;
    return (
        <PanelFrame state={props.viewer.side} name={item.name} kind={kindOfFamily(item.family)} versions={[]} shown={null} toolbar={toolbar} fullScreen={props.fullScreen}
            onDownload={exported ? () => { exported.run().catch(failed); } : null}>
            <DocumentPreview item={item} />
        </PanelFrame>
    );
}

function LibraryPanel({ props, item }: { props: FileViewerProps; item: LibraryItem }) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const id = item.row.id;
    const picture = item.row.file?.family === 'picture';
    const file = useLibraryFile(picture ? null : id);
    const view = file.data;
    const hooks: LibraryFileHooks = {
        documentId: id,
        downloadUrl: (version) => libraryFileDownloadUrl(id, version),
        ...(view?.canEdit ? { restore: async (version: number) => { const made = await restoreLibraryFile(id, version); await qc.invalidateQueries({ queryKey: docKeys.all }); return made; } } : {}),
    };
    // A reader may look and ask; a change becomes their own copy, and the line says so.
    const readOnly = view?.canEdit === false;
    const line = readOnly ? `${props.libraryLine(item)} · ${t('documents_overview.read_only', 'Read only')}` : props.libraryLine(item);
    const toolbar = <Toolbar line={line} name={item.name} title={editHint(t, readOnly)}
        onEdit={() => props.onAskBee(props.viewed, props.viewer.side.file?.version ?? null)} shared={sharedOf(props, item)} />;
    if (picture) return <LibraryPicture props={props} item={item} toolbar={toolbar} />;
    return <SideFilePanel state={props.viewer.side} messages={view ? libraryMessages(view, item.name) : []} conversationId={null} readOnly library={hooks} toolbar={toolbar} fullScreen={props.fullScreen} />;
}

export default function FileViewer(props: FileViewerProps) {
    const { t } = useTranslation();
    const inProject = useProjectWhere();
    const { viewed, viewer } = props;
    if (viewed.kind === 'library') return <LibraryPanel props={props} item={viewed.item} />;
    if (viewed.kind === 'document') return <DocumentPanel props={props} item={viewed.item} />;
    const { conversation } = viewed.item;
    const title = conversation.title || t('documents_overview.origin.untitled_chat', 'Untitled chat');
    const where = conversation.projectId ? inProject(conversation.projectId) : t('documents_overview.where.private', 'Private');
    const toolbar = <Toolbar line={`${t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title })} · ${where}`} name={viewed.item.name}
        title={editHint(t, false)} onEdit={() => props.onAskBee(viewed, viewer.side.file?.version ?? null)} />;
    if (viewed.kind === 'picture') return <ChatPicture props={props} item={viewed.item} toolbar={toolbar} />;
    // The chat's files, so the version label lists the file's versions as it does beside the chat.
    return (
        <ChatFilesContext.Provider value={chatFileList(conversation.messages)}>
            <SideFilePanel state={viewer.side} messages={conversation.messages} conversationId={null} readOnly toolbar={toolbar} fullScreen={props.fullScreen} />
        </ChatFilesContext.Provider>
    );
}
