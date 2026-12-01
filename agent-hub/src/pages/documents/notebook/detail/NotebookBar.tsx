// The bar of a notebook: the one editor bar (EditorBar) every document has.
// Ask Bee opens the notebook's chat; Share and the home chip open who can read
// it; Download holds Word, PDF and, when they are set up, signing and
// Nextcloud; the three-dot menu holds the rest. Under it a row with the
// notebook's own tool, its sources, and a line of facts.

import { useQuery } from '@tanstack/react-query';
import { Cloud, Command, Eye, FileDown, FileType2, History, Library, ListTree, Maximize2, MessagesSquare, PenTool } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import ItemHomeControl, { type HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import EditorBar, { homeOf, type EditorMenuItem } from '../../editor/EditorBar';
import { useFilingItem, useProjectItem, type useRenameItem } from '../../editor/editorBarParts';
import { useAudiencePeople } from '../../editor/useAudiencePeople';
import { docKeys } from '../../documentQueries';
import { documentRequest } from '../../documentsApi';
import DocumentSharingDialog from '../../library/DocumentSharingDialog';
import { BUTTON } from '../../spreadsheet/SheetStates';
import type { NotebookDetailData } from '../notebookQueries';

interface Sharing { audience?: 'private' | 'organisation' | 'restricted'; sharedGroups?: string[]; sharedUserIds?: string[] }

/** One drawer or panel of the notebook: shown or not, and the way to change that. */
interface NotebookPanelToggle { open: boolean; toggle: () => void }

export interface NotebookBarProps {
    data: NotebookDetailData;
    me: { id: string; name?: string } | null;
    readOnly: boolean;
    isPanel: boolean;
    onLeave: () => void;
    onRename: (name: string) => void;
    rename: ReturnType<typeof useRenameItem>;
    /** Who else is here, the save state. */
    status: ReactNode;
    meta: string;
    /** Ask Bee: the notebook's chat, or (beside a chat) that chat. */
    bee: NotebookPanelToggle;
    /** Absent beside a chat, where the chat is what reads. */
    sources: NotebookPanelToggle | null;
    outline: NotebookPanelToggle | null;
    history: NotebookPanelToggle;
    comments: NotebookPanelToggle | null;
    onPalette: () => void;
    onOpenProject: (projectId: string) => void;
    onOpenInStudio?: () => void;
    /** The notebook moved or is shared differently: read it again. */
    onChanged: () => void;
    exports: {
        hasContent: boolean; busy: boolean; onExport: (format: 'pdf' | 'docx') => void;
        onSign?: () => void; onNextcloud?: () => void;
    };
}

const isOwnedBy = (nb: NotebookDetailData['notebook'], me: NotebookBarProps['me']) => nb.role === 'owner' || (!!me && nb.userId === me.id);

/** The notebook as the menu and the dialogs of every document know it. */
function asDocument({ notebook: nb, project }: NotebookDetailData, readOnly: boolean, sharing: Sharing | undefined) {
    return {
        id: nb.id, name: nb.name, docType: 'notebook', userId: nb.userId, projectId: nb.projectId, sharing,
        projectRole: project?.role, editable: !readOnly, archived: nb.archived, managed: nb.managed,
    };
}

/** Who can open the notebook: its chip, the Share dialog behind it and the owner's audience editor. */
function useNotebookHome({ data, me, readOnly, isPanel, onLeave, onChanged }: Pick<NotebookBarProps, 'data' | 'me' | 'readOnly' | 'isPanel' | 'onLeave' | 'onChanged'>) {
    const { t } = useTranslation();
    const { notebook: nb, project } = data;
    const [overlay, setOverlay] = useState<HomeOverlay>(null);
    const [audienceOpen, setAudienceOpen] = useState(false);
    const isOwner = isOwnedBy(nb, me);
    const sharing = useQuery({
        queryKey: [...docKeys.all, 'sharing', 'notebook', nb.id], enabled: isOwner && !project,
        queryFn: async () => (await documentRequest(`/notebooks/${encodeURIComponent(nb.id)}/sharing`) as { sharing: Sharing }).sharing,
    });
    const doc = asDocument(data, readOnly, sharing.data);
    const filing = useFilingItem(doc, me?.id ?? null, { isPanel, onLeave, onChanged });
    const people = useAudiencePeople(doc, { id: me?.id ?? null, name: me?.name }, isOwner && overlay === 'share');
    const chip = (
        <ItemHomeControl kind="notebook" id={nb.id} name={nb.name} project={project ? { id: project.id, name: project.name } : null}
            isOwner={isOwner} me={me?.id} meName={me?.name} home={homeOf(doc, project?.name || t('doc_redesign.home.project', 'In a project'))} people={people}
            onMove={filing.open} onEditAudience={() => setAudienceOpen(true)} overlay={overlay} onOverlayChange={setOverlay} onChanged={onChanged} />
    );
    const dialog = audienceOpen
        ? <DocumentSharingDialog row={{ id: nb.id, name: nb.name, docType: 'notebook', userId: nb.userId }} onClose={() => setAudienceOpen(false)} />
        : null;
    return { chip, dialog, filing, open: setOverlay };
}

function useDownloads({ exports: x }: NotebookBarProps): EditorMenuItem[] {
    const { t } = useTranslation();
    const off = !x.hasContent || x.busy;
    return [
        { id: 'docx', label: t('documents_editor.download.word', 'Download Word'), icon: FileType2, disabled: off, onSelect: () => x.onExport('docx') },
        { id: 'pdf', label: t('documents.download_pdf', 'Download PDF'), icon: FileDown, disabled: off, onSelect: () => x.onExport('pdf') },
        ...(x.onSign ? [{ id: 'sign', label: t('notebooks.send_for_signing', 'Send for signing'), icon: PenTool, disabled: off, onSelect: x.onSign }] : []),
        ...(x.onNextcloud ? [{ id: 'nextcloud', label: t('notebooks.export_nextcloud', 'Save to Nextcloud'), icon: Cloud, disabled: off, onSelect: x.onNextcloud }] : []),
    ];
}

function useMore(props: NotebookBarProps, home: ReturnType<typeof useNotebookHome>): EditorMenuItem[] {
    const { t } = useTranslation();
    const { data, rename, outline, history, comments, isPanel } = props;
    const project = useProjectItem(data.notebook.projectId, isPanel, props.onOpenProject);
    const items: Array<EditorMenuItem | null | false | undefined> = [
        rename.item,
        { id: 'outline', label: t('documents.outline.title', 'Outline'), icon: ListTree, disabled: !outline, onSelect: () => outline?.toggle() },
        comments && { id: 'comments', label: t('documents.comments', 'Comments'), icon: MessagesSquare, onSelect: comments.toggle },
        { id: 'history', label: t('documents.history', 'History'), icon: History, onSelect: history.toggle },
        { id: 'commands', label: t('documents_editor.menu.commands', 'All commands'), icon: Command, onSelect: props.onPalette },
        ...home.filing.items,
        ...project,
        isPanel && !!props.onOpenInStudio && { id: 'full-screen', label: t('doc_redesign.menu.full_screen', 'Open full screen'), icon: Maximize2, onSelect: props.onOpenInStudio },
    ];
    return items.filter((x): x is EditorMenuItem => !!x);
}

/** The notebook's own row: its sources, and the facts. */
function ToolRow({ sources, meta }: Pick<NotebookBarProps, 'sources' | 'meta'>) {
    const { t } = useTranslation();
    if (!sources) return null;
    return (
        <div className="flex h-11 shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] px-4 md:px-8" data-testid="notebook-tool-row">
            <button type="button" className={BUTTON} aria-pressed={sources.open} onClick={sources.toggle}>
                <Library size={14} aria-hidden="true" />{t('notebooks.sources', 'Sources')}
            </button>
            <span className={cx('min-w-0 truncate text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="notebook-meta">{meta}</span>
        </div>
    );
}

export default function NotebookBar(props: NotebookBarProps) {
    const { t } = useTranslation();
    const { data, readOnly, rename } = props;
    const home = useNotebookHome(props);
    const downloads = useDownloads(props);
    const more = useMore(props, home);
    const status = (
        <>
            {readOnly && (
                <span className={cx('inline-flex shrink-0 items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="notebook-view-only"
                    title={t('notebooks.view_only_hint', 'You can read this notebook and chat with it, but not change it.')}>
                    <Eye size={13} aria-hidden="true" />{t('notebooks.view_only', 'View only')}
                </span>
            )}
            {props.status}
        </>
    );
    return (
        <div data-testid="notebook-header">
            <EditorBar name={data.notebook.name} onRename={readOnly ? undefined : props.onRename} isPanel={props.isPanel} onLeave={props.onLeave}
                home={home.chip} status={status} askBee={{ onClick: props.bee.toggle, pressed: props.bee.open }}
                share={{ onClick: () => home.open('share'), hint: t('documents_editor.notebook.share_hint', 'Who can open this notebook') }}
                downloads={downloads} more={more} />
            <ToolRow sources={props.sources} meta={props.meta} />
            {home.dialog}
            {home.filing.dialog}
            {rename.dialog}
        </div>
    );
}
