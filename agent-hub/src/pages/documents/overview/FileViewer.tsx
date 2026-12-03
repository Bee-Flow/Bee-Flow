// A file open on the right, in the chat's own file panel (SideFilePanel) inside Documents: a file from a chat
// read-only (it is changed in its chat), a file in the library with its versions' own download and, for whoever may
// change it, its restore. A picture shows in the same frame (PicturePanel), fitted, with zoom. Under the bar where
// it came from as plain text, and the one "Ask Bee" button.
import type { ReactNode } from 'react';
import { MessageCircle, Pencil } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { libraryFileDownloadUrl, restoreLibraryFile } from '@/api/libraryFilesApi';
import SideFilePanel, { type LibraryFileHooks } from '@/components/chat/sideFile/SideFilePanel';
import PicturePanel, { PanelFrame } from '@/components/chat/sideFile/PicturePanel';
import toast from '@/components/shared/Toast';
import { openBeeNextTime } from '../editor/useBeeOpen';
import DocumentPreview from './DocumentPreview';
import { exportOf } from './rowMenu';
import { storageFileUrl } from '@/components/chat/sideFile/fileVersions';
import { resolveUrl } from '@/components/chat/MessageItem/messageItemHelpers';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { docKeys } from '../documentQueries';
import { kindOfFamily } from './families';
import type { ChatItem, PictureItem } from './chatItems';
import { libraryMessages, useLibraryFile } from './libraryFile';
import type { LibraryItem } from './overviewItems';
import type { FileViewer as Viewer, Viewed } from './useFileViewer';

export interface FileViewerProps {
    viewer: Viewer;
    viewed: Viewed;
    /** Where a library file lives and came from ("Private · Added by you"). */
    libraryLine: (item: LibraryItem) => string;
    onAskBee: (viewed: Viewed, version: number | null) => void;
    /** A Bee Flow document in its editor. */
    onEdit: (item: LibraryItem) => void;
    me: string | null;
    fullScreen: boolean;
}

function Toolbar({ line, onAsk, title, onEdit, mayEdit = true }: { line: string; onAsk: () => void; title: string; onEdit?: () => void; mayEdit?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--ui-border)] px-4 py-2" data-testid="file-viewer-toolbar">
            <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text-muted)]', TEXT_SM)} title={line}>{line}</span>
            {onEdit && (
                <Button size="sm" variant="secondary" icon={Pencil} onClick={onEdit} data-testid="document-edit">
                    {mayEdit ? t('documents_overview.edit', 'Edit') : t('documents_overview.open_in_editor', 'Open in editor')}
                </Button>
            )}
            <Button size="sm" variant="secondary" icon={MessageCircle} onClick={onAsk} title={title} data-testid="ask-bee">
                {t('documents_overview.ask_bee', 'Ask Bee')}
            </Button>
        </div>
    );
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

/** Whether this reader may change the document: its owner, or an editor of it or of its project. */
const mayEdit = (item: LibraryItem, me: string | null): boolean => {
    const { row } = item;
    return (!!me && row.userId === me) || row.sharingRole === 'editor' || row.projectRole === 'owner' || row.projectRole === 'editor';
};

/** A Bee Flow document read-only: Edit opens its editor, Ask Bee opens it with its "Ask Bee" panel. */
function DocumentPanel({ props, item }: { props: FileViewerProps; item: LibraryItem }) {
    const { t } = useTranslation();
    const exported = exportOf(item.row, t);
    const failed = () => toast.error(t('documents_overview.menu.download_failed', 'The file could not be made. Try again.'));
    const toolbar = <Toolbar line={props.libraryLine(item)} title={t('documents_overview.ask_bee_in_editor', 'Opens it with Ask Bee beside it')}
        onEdit={() => props.onEdit(item)} mayEdit={mayEdit(item, props.me)} onAsk={() => { openBeeNextTime(); props.onEdit(item); }} />;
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
        downloadUrl: (version) => libraryFileDownloadUrl(id, version),
        ...(view?.canEdit ? { restore: (version: number) => restoreLibraryFile(id, version).then(() => qc.invalidateQueries({ queryKey: docKeys.all })) } : {}),
    };
    const toolbar = <Toolbar line={props.libraryLine(item)} title={t('documents_overview.ask_bee_new_chat', 'New chat with this file')}
        onAsk={() => props.onAskBee(props.viewed, props.viewer.side.file?.version ?? null)} />;
    if (picture) return <LibraryPicture props={props} item={item} toolbar={toolbar} />;
    return <SideFilePanel state={props.viewer.side} messages={view ? libraryMessages(view, item.name) : []} conversationId={null} readOnly library={hooks} toolbar={toolbar} fullScreen={props.fullScreen} />;
}

export default function FileViewer(props: FileViewerProps) {
    const { t } = useTranslation();
    const { viewed, viewer } = props;
    if (viewed.kind === 'library') return <LibraryPanel props={props} item={viewed.item} />;
    if (viewed.kind === 'document') return <DocumentPanel props={props} item={viewed.item} />;
    const { conversation } = viewed.item;
    const title = conversation.title || t('documents_overview.origin.untitled_chat', 'Untitled chat');
    const where = conversation.projectId ? t('documents_overview.where.project', 'In a project') : t('documents_overview.where.private', 'Private');
    const toolbar = <Toolbar line={`${t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title })} · ${where}`} title={t('documents_overview.ask_bee_open_chat', 'Opens the chat ‘{title}’', { title })}
        onAsk={() => props.onAskBee(viewed, viewer.side.file?.version ?? null)} />;
    if (viewed.kind === 'picture') return <ChatPicture props={props} item={viewed.item} toolbar={toolbar} />;
    return <SideFilePanel state={viewer.side} messages={conversation.messages} conversationId={null} readOnly toolbar={toolbar} fullScreen={props.fullScreen} />;
}
