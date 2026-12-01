// Documents tab of the project workspace: the documents filed in the project
// (a dot on the ones somebody else changed since the reader looked), "New
// document" straight into it (the same "Start a document" gallery as the
// Studio: every document type, a notebook, a spreadsheet, the starters and the
// reader's own templates), "Add existing" from the caller's own, and the
// document itself opened in place (sub = document id).

import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FilePlus2, FileText, FolderInput, LayoutGrid, List, Pin } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import {
    useCreateProjectDocument, useCreateProjectNotebook, useMyTemplatesQuery, useProjectSection, type NewDocumentVars, type ProjectDocument, type ProjectNotebook,
} from '@/api/queries/projectContent';
import { projectKeys } from '@/api/queries/projects';
import useTranslation, { readingLocale } from '@/hooks/useTranslation';
import StarterGallery, { type NewChoice } from '@/pages/documents/library/StarterGallery';
import { DocumentPlaceProvider } from '@/pages/documents/editor/documentPlace';
import DocumentCard, { CARD_GRID } from '@/pages/documents/library/DocumentCard';
import { useLibraryLayout, type LibraryLayout } from '@/pages/documents/library/LibraryControls';
import useRelativeTime from '@/hooks/useRelativeTime';
import { Menu } from '@/ui/Menu';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { projectErrorText } from '../projectErrorText';
import { lazy } from '@/utils/lazyWithReload';
import EmptyState from '@/components/shared/EmptyState';
import { GhostButton, LoadingRow, Notice, PrimaryButton, ViewerNote, WorkspaceColumn } from '../workspaceUi';
import SectionToolbar from '../SectionToolbar';
import { FilterChip } from '@/ui/FilterChip';
import { MoveOutDialog } from '../../frame/MoveHomeDialogs';
import ProjectItemRows, { useRowMenuItems, type RowItem } from '../../frame/ProjectItemRows';
import { useItemPin, type ItemPin } from '../../frame/useItemPin';
import ItemViewers from '../ItemViewers';
import { docTypeLabel } from './labels';
import DocumentFolderBar, { MoveToFolderButton } from './DocumentFolderBar';
import { DocumentPicker, NotebookPicker } from './pickers';
import { useDocumentFolderView } from './useDocumentFolderView';
import { canEditContent, canRemoveItem, type ContentTabProps } from './types';
import { useMemberNames } from './useContentActions';
import { useMarkSeenWhenOpen, useProjectUnread } from '../useProjectUnread';

const DocumentEditor = lazy(() => import('@/pages/documents/DocumentEditor'));

/** One document, full width, with its own Back; marked seen once it has been open a moment. */
function DocumentPane({ projectId, documentId, onOpenSub, currentUser }: { projectId: string; documentId: string; onOpenSub: ContentTabProps['onOpenSub']; currentUser: ContentTabProps['currentUser'] }) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const unread = useProjectUnread(projectId);
    useMarkSeenWhenOpen(unread, { type: 'document', id: documentId });
    const refresh = () => { qc.invalidateQueries({ queryKey: projectKeys.resources(projectId) }); };
    return (
        <div className="h-full min-h-0" data-testid="project-document-pane">
            <Suspense fallback={<LoadingRow centered label={t('project_content.document_loading', 'Opening the document…')} />}>
                <DocumentPlaceProvider value="project"><DocumentEditor
                    key={documentId}
                    documentId={documentId}
                    variant="page"
                    onBack={() => { refresh(); onOpenSub(null); }}
                    onRenamed={refresh}
                    currentUser={currentUser ? { id: currentUser.id, name: currentUser.name } : null}
                /></DocumentPlaceProvider>
            </Suspense>
        </div>
    );
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** What a choice in the gallery files into the project; a notebook is made elsewhere. */
function documentVars(choice: Exclude<NewChoice, { type: 'notebook' }>, t: Translate, locale: string): NewDocumentVars {
    switch (choice.type) {
        case 'page': return { name: t('documents.untitled_page', 'Untitled page'), docType: 'page' };
        // The language decides how the new sheet reads typed numbers (1,5 or 1.5).
        case 'spreadsheet': return { name: t('documents.sheet.untitled', 'Untitled spreadsheet'), docType: 'spreadsheet', locale };
        case 'template': return { name: choice.template.name, templateId: choice.template.id };
        case 'deck':
            return choice.starter
                ? { name: choice.starter.name, starterId: choice.starter.id, locale }
                : { name: t('documents.untitled_deck', 'Untitled presentation'), docType: 'presentation' };
        default:
            return choice.starter
                ? { name: choice.starter.name, starterId: choice.starter.id, locale }
                : { name: t('documents.untitled', 'Untitled document'), docType: 'document' };
    }
}

function useDocumentCreate(projectId: string, onCreated: (doc: ProjectDocument) => void, onOpenTab: ContentTabProps['onOpenTab']) {
    const { t, locale: preferred, strings } = useTranslation();
    const locale = readingLocale(preferred, strings, ['documents.new.title']) || 'en';
    const create = useCreateProjectDocument(projectId);
    const createNotebook = useCreateProjectNotebook(projectId);
    const failure = create.error || createNotebook.error;
    const choose = (choice: NewChoice) => {
        if (choice.type === 'notebook') {
            createNotebook.mutate({ name: t('documents.notebook.untitled', 'Untitled notebook') }, { onSuccess: (nb) => onOpenTab?.('notebooks', nb.id) });
            return;
        }
        create.mutate(documentVars(choice, t, locale), { onSuccess: onCreated });
    };
    return {
        choose, busy: create.isPending || createNotebook.isPending,
        error: failure ? projectErrorText(t, failure) : null,
        reset: () => { create.reset(); createNotebook.reset(); },
    };
}

type DocKind = 'all' | 'text' | 'spreadsheet' | 'presentation' | 'notebook';

const kindOfDoc = (doc: ProjectDocument): Exclude<DocKind, 'all' | 'notebook'> =>
    (doc.docType === 'spreadsheet' || doc.docType === 'presentation' ? doc.docType : 'text');

/** The Kind filter: Text, Spreadsheet, Presentation, Notebook (notebooks are documents too). */
function KindFilter({ value, onChange, notebooks }: { value: DocKind; onChange: (k: DocKind) => void; notebooks: boolean }) {
    const { t } = useTranslation();
    const kinds: Array<{ id: Exclude<DocKind, 'all'>; label: string }> = [
        { id: 'text', label: t('project_frame.kind.text', 'Text') },
        { id: 'spreadsheet', label: t('project_frame.kind.spreadsheet', 'Spreadsheet') },
        { id: 'presentation', label: t('project_frame.kind.presentation', 'Presentation') },
        ...(notebooks ? [{ id: 'notebook' as const, label: t('project_home.recent.notebook', 'Notebook') }] : []),
    ];
    return (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('project_frame.kind.label', 'Kind')} data-testid="documents-kind">
            {kinds.map((k) => <FilterChip key={k.id} label={k.label} selected={value === k.id} onChange={(on) => onChange(on ? k.id : 'all')} />)}
        </div>
    );
}

type FolderView = ReturnType<typeof useDocumentFolderView<ProjectDocument>>;

/** The folder tabs, and what went wrong with the last folder action. */
function FolderSection({ folders, total, canEdit }: { folders: FolderView; total: number; canEdit: boolean }) {
    const { t } = useTranslation();
    return (
        <>
            <DocumentFolderBar
                folders={folders.folders} counts={folders.counts} total={total} current={folders.current}
                onSelect={folders.select} canEdit={canEdit} busy={folders.busy}
                onCreate={folders.create} onRename={folders.rename} onDelete={folders.remove}
            />
            {folders.failed && <Notice tone="error" role="alert" icon={AlertTriangle}>{t('doc_folders.folder_failed', 'That did not work. Try again.')}</Notice>}
        </>
    );
}

/** Documents and notebooks as the standard rows, filtered by kind and search. */
function useDocumentRows({ projectId, documents, notebooks, kind, search, role, me, folders, canEdit, isUnread }: {
    projectId: string; documents: ProjectDocument[]; notebooks: ProjectNotebook[]; kind: DocKind; search: string; role: ContentTabProps['role'];
    me: string | null; folders: FolderView; canEdit: boolean; isUnread: (id: string) => boolean;
}): RowItem[] {
    const { t } = useTranslation();
    const ownerName = useMemberNames(projectId, me);
    const q = search.trim().toLowerCase();
    const match = (name: string) => !q || name.toLowerCase().includes(q);
    // Who changed it last, when that is not its owner: "edited by Eddie" (nothing for a name the project does not know).
    const editedBy = (d: ProjectDocument): string => {
        if (!d.updatedBy || d.updatedBy === d.userId) return '';
        if (d.updatedBy === me) return t('project_reach.edited_by_you', 'edited by you');
        const name = ownerName(d.updatedBy);
        return name ? t('documents.library.edited_by', 'edited by {name}', { name }) : '';
    };
    const docs: RowItem[] = kind === 'notebook' ? [] : documents
        .filter((d) => (kind === 'all' || kindOfDoc(d) === kind) && match(d.name || ''))
        .map((d) => ({
            id: d.id, kind: 'document', title: d.name, docType: d.docType,
            details: [ownerName(d.userId), editedBy(d)], at: d.updatedAt || d.createdAt || null,
            unread: isUnread(d.id), movable: canRemoveItem(role, d.userId, me),
            trailing: (
                <>
                    <ItemViewers type="document" id={d.id} />
                    {canEdit && (
                        <MoveToFolderButton folders={folders.folders} currentFolderId={folders.placements[d.id] || null}
                            documentName={d.name} onMove={(folderId) => folders.move(d.id, folderId)} />
                    )}
                </>
            ),
        }));
    // Folders hold documents only: a folder view lists no notebooks.
    const nbs: RowItem[] = (kind === 'all' || kind === 'notebook') && !folders.current ? notebooks
        .filter((n) => match(n.name || ''))
        .map((n) => ({
            id: n.id, kind: 'notebook', title: n.name || t('documents.notebook.untitled', 'Untitled notebook'),
            details: [ownerName(n.userId)], at: n.lastActivityAt || null, movable: canRemoveItem(role, n.userId, me),
        })) : [];
    return [...docs, ...nbs];
}

function DocumentsEmpty({ onCreate }: { onCreate: (() => void) | null }) {
    const { t } = useTranslation();
    return (
        <EmptyState
            icon={<FileText className="w-10 h-10" />}
            title={t('project_content.documents_empty_title', 'No documents yet')}
            description={t('project_frame.documents.empty', 'Write proposals, reports and calculations together. Everyone in the project can read them; editors can change them.')}
            action={onCreate ? { label: t('project_content.documents_new', 'New document'), onClick: onCreate } : undefined}
        />
    );
}

function MoveHereButtons({ notebooks, onPick }: { notebooks: boolean; onPick: (kind: 'document' | 'notebook') => void }) {
    const { t } = useTranslation();
    return (
        // One quiet menu beside "New document": two more buttons in two more styles made the row a toolbar of its own.
        <span data-testid="documents-add-existing">
            <Menu label={t('project_frame.move.menu', 'Move here')} icon={FolderInput} button={{ variant: 'secondary', size: 'sm' }} items={[
                { id: 'move-document', label: t('project_frame.move.existing_document', 'Move an existing document here'), icon: FolderInput, onSelect: () => onPick('document') },
                ...(notebooks ? [{ id: 'move-notebook', label: t('project_frame.move.existing_notebook', 'Move a notebook here'), icon: FolderInput, onSelect: () => onPick('notebook') }] : []),
            ]} />
        </span>
    );
}

/**
 * The documents and notebooks as cards with a picture of each (pages/documents/library/DocumentCard, as in
 * the library): the kind and when on the first line, the people on the second; who is looking and the
 * folder button on the picture, the pin and the unread dot under the lines.
 */
function DocumentCards({ rows, kindLabel, onOpen, onMoveOut, pin }: {
    rows: RowItem[]; kindLabel: (r: RowItem) => string; onOpen: (r: RowItem) => void; onMoveOut: (r: RowItem) => void; pin: ItemPin;
}) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const menuFor = useRowMenuItems();
    return (
        <ul className={CARD_GRID} data-testid="project-documents">
            {rows.map((item) => {
                const pinned = pin.isPinned(item.kind, item.id);
                return (
                    <DocumentCard key={`${item.kind}-${item.id}`} testId={`project-${item.kind}-${item.id}`} title={item.title} wrapTitle
                        row={{ id: item.id, docType: item.kind === 'notebook' ? 'notebook' : item.docType || 'document', name: item.title, updatedAt: item.at || undefined }}
                        lines={[[kindLabel(item), item.at ? rel(item.at) : ''].filter(Boolean).join(' · '), item.details.filter(Boolean).join(' · ')]}
                        onOpen={() => onOpen(item)}
                        overlay={item.trailing ? <span className="absolute left-2 top-2 flex items-center gap-1 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] px-1 shadow-[0_1px_2px_rgba(16,24,40,.12)]">{item.trailing}</span> : undefined}
                        tags={(pinned || item.unread) ? (
                            <>
                                {pinned && <Pin className="size-3.5 text-[var(--ui-text-muted)]" role="img" aria-label={t('project_home.pinned', 'Pinned for everyone')} data-testid={`project-${item.kind}-pinned-${item.id}`} />}
                                {item.unread && (
                                    <span className="size-2 rounded-full bg-[var(--ui-accent)]" data-testid={`project-${item.kind}-unread-${item.id}`}>
                                        <span className="sr-only">{t('documents.project.unread', 'Changed since you last looked')}</span>
                                    </span>
                                )}
                            </>
                        ) : undefined}
                        menu={<Menu items={menuFor(item, onOpen, onMoveOut, pin)} label={t('project_frame.row.menu', 'Actions for {name}', { name: item.title })} />} />
                );
            })}
        </ul>
    );
}

/** Cards or rows: the same choice as in the library (and kept with it). */
function LayoutChoice({ value, onChange }: { value: LibraryLayout; onChange: (next: LibraryLayout) => void }) {
    const { t } = useTranslation();
    return (
        <SegmentedControl iconOnly className="shrink-0" label={t('doc_library.layout', 'Show as')} value={value} onChange={onChange}
            options={[{ id: 'grid', label: t('doc_library.layout_grid', 'Cards'), icon: LayoutGrid }, { id: 'list', label: t('doc_library.layout_list', 'List'), icon: List }]} />
    );
}

/** Could not load, loading, nothing yet, nothing matching, or the cards or rows. */
function DocumentsBody({ status, total, rows, filtered, onRetry, onCreate, onOpen, onMoveOut, pin, layout }: {
    status: 'loading' | 'error' | 'ok'; total: number; rows: RowItem[]; filtered: boolean; onRetry: () => void;
    onCreate: (() => void) | null; onOpen: (r: RowItem) => void; onMoveOut: (r: RowItem) => void; pin: ItemPin; layout: LibraryLayout;
}) {
    const { t } = useTranslation();
    if (status === 'error') return <Notice tone="error" role="alert" icon={AlertTriangle} action={<GhostButton onClick={onRetry}>{t('project_content.retry', 'Try again')}</GhostButton>}>{t('project_content.documents_error', 'The documents of this project could not be loaded.')}</Notice>;
    if (status === 'loading') return <LoadingRow label={t('project_home.loading', 'Loading…')} />;
    if (total === 0) return <DocumentsEmpty onCreate={onCreate} />;
    if (rows.length === 0) return <p className="text-sm text-[var(--text-tertiary)]">{filtered ? t('project_content.no_matches', 'Nothing matches your search.') : t('documents.folder_empty', 'This folder has no documents yet.')}</p>;
    const kindLabel = (r: RowItem) => (r.kind === 'notebook' ? t('project_home.recent.notebook', 'Notebook') : docTypeLabel(t, r.docType));
    if (layout === 'grid') return <DocumentCards rows={rows} kindLabel={kindLabel} onOpen={onOpen} onMoveOut={onMoveOut} pin={pin} />;
    return <ProjectItemRows items={rows} testId="project-documents" kindLabel={kindLabel} onOpen={onOpen} onMoveOut={onMoveOut} pin={pin} />;
}

const pickerFromIntent = (canEdit: boolean, intent: ContentTabProps['intent']): 'document' | null => (canEdit && intent === 'add' ? 'document' : null);

/** A document opens in place; a notebook in the notebook pane (not for a reader who may not use notebooks). */
function openRow(r: RowItem, notebooksOn: boolean, onOpenSub: ContentTabProps['onOpenSub'], onOpenTab: ContentTabProps['onOpenTab']) {
    if (r.kind !== 'notebook') onOpenSub(r.id);
    else if (notebooksOn) onOpenTab?.('notebooks', r.id);
}

function DocumentsDialogs({ projectId, projectName, me, picker, inProject, movingOut, onClosePicker, onCloseMove }: {
    projectId: string; projectName: string; me: string | null; picker: 'document' | 'notebook' | null; inProject: ReadonlySet<string>;
    movingOut: RowItem | null; onClosePicker: () => void; onCloseMove: () => void;
}) {
    return (
        <>
            {picker === 'document' && <DocumentPicker projectId={projectId} open onClose={onClosePicker} inProject={inProject} currentUserId={me} />}
            {picker === 'notebook' && <NotebookPicker projectId={projectId} open onClose={onClosePicker} inProject={inProject} />}
            {movingOut && movingOut.kind !== 'meeting' && (
                <MoveOutDialog projectId={projectId} projectName={projectName} kind={movingOut.kind} id={movingOut.id} name={movingOut.title} onClose={onCloseMove} />
            )}
        </>
    );
}

function DocumentsList({ projectId, project, role, currentUser, onOpenSub, onOpenTab, intent, notebooksEnabled, inLibrary }: DocumentsTabProps) {
    const { t } = useTranslation();
    const canEdit = canEditContent(role);
    const notebooksOn = notebooksEnabled !== false;
    const me = currentUser?.id || null;
    const [search, setSearch] = useState('');
    const [kind, setKind] = useState<DocKind>('all');
    const [createOpen, setCreateOpen] = useState(() => canEdit && intent === 'create');
    const [picker, setPicker] = useState<'document' | 'notebook' | null>(() => pickerFromIntent(canEdit, intent));
    const [movingOut, setMovingOut] = useState<RowItem | null>(null);
    const [layout, setLayout] = useLibraryLayout();
    const section = useProjectSection<ProjectDocument>(projectId, 'documents');
    const notebookSection = useProjectSection<ProjectNotebook>(projectId, 'notebooks');
    const unread = useProjectUnread(projectId);
    const pin = useItemPin(projectId, role);
    const items = section.items;
    const notebooks = useMemo(() => (notebooksOn ? notebookSection.items : []), [notebooksOn, notebookSection.items]);
    const create = useDocumentCreate(projectId, (doc) => { setCreateOpen(false); onOpenSub(doc.id); }, onOpenTab);
    // Own templates, and whether the reader may make a spreadsheet, are asked only once the gallery is open.
    const mine = useMyTemplatesQuery(createOpen);
    const inProject = useMemo(() => new Set([...items.map(d => d.id), ...notebooks.map(n => n.id)]), [items, notebooks]);
    const folders = useDocumentFolderView(projectId, items);
    const rows = useDocumentRows({
        projectId, documents: folders.shown, notebooks, kind, search, role, me, folders, canEdit, isUnread: (id) => unread.isUnread('document', id),
    });
    const openCreate = () => { create.reset(); setCreateOpen(true); };
    const total = items.length + notebooks.length;

    return (
        <WorkspaceColumn testId="project-documents-tab">
            <SectionToolbar
                kind="document"
                title={t('project_content.documents_title', 'Documents')}
                headed={!inLibrary}
                count={section.status === 'ok' ? total : null}
                search={search} onSearch={total === 0 ? undefined : setSearch}
                searchLabel={t('find.filter.documents', 'Filter documents')}
                primary={canEdit && <PrimaryButton icon={FilePlus2} onClick={openCreate} testId="documents-new">{t('project_content.documents_new', 'New document')}</PrimaryButton>}
                extras={canEdit && <MoveHereButtons notebooks={notebooksOn} onPick={setPicker} />}
                filters={total > 0 && (
                    <>
                        <KindFilter value={kind} onChange={setKind} notebooks={notebooksOn && notebooks.length > 0} />
                        <LayoutChoice value={layout} onChange={setLayout} />
                    </>
                )}
            />
            {items.length > 0 && <FolderSection folders={folders} total={items.length} canEdit={canEdit} />}
            {!canEdit && <ViewerNote archived={!!project.archivedAt}>{t('project_content.documents_viewer_note', 'You can read the documents in this project. Ask the owner for editor access to add or change them.')}</ViewerNote>}
            <DocumentsBody status={section.status} total={total} rows={rows} filtered={!!search.trim() || kind !== 'all'} onRetry={section.refetch}
                onCreate={canEdit ? openCreate : null}
                onOpen={(r) => openRow(r, notebooksOn, onOpenSub, onOpenTab)}
                onMoveOut={setMovingOut} pin={pin} layout={layout} />
            <StarterGallery
                open={createOpen} busy={create.busy} error={create.error}
                notebooks={notebooksOn} spreadsheets={mine.data?.spreadsheets === true} templates={mine.data?.templates}
                onChoose={create.choose} onClose={() => setCreateOpen(false)}
            />
            <DocumentsDialogs projectId={projectId} projectName={project.name} me={me} picker={picker} inProject={inProject}
                movingOut={movingOut} onClosePicker={() => setPicker(null)} onCloseMove={() => setMovingOut(null)} />
        </WorkspaceColumn>
    );
}

/** `inLibrary`: shown as a part of the Library, which gives it its heading. */
type DocumentsTabProps = ContentTabProps & { inLibrary?: boolean };

export default function DocumentsTab(props: DocumentsTabProps) {
    if (props.sub) return <DocumentPane projectId={props.projectId} documentId={props.sub} onOpenSub={props.onOpenSub} currentUser={props.currentUser} />;
    return <DocumentsList {...props} />;
}
