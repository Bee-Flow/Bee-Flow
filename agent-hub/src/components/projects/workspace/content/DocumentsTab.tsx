// Documents tab of the project workspace: the documents filed in the project
// (a dot on the ones somebody else changed since the reader looked), "New
// document" straight into it (the same "Start a document" gallery as the
// Studio: every document type, a notebook, a spreadsheet, the starters and the
// reader's own templates), "Add existing" from the caller's own, and the
// document itself opened in place (sub = document id).

import { AlertTriangle, FilePlus2, FileUp, FolderInput, LayoutGrid, List } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useCreateProjectDocument, useCreateProjectNotebook, useProjectSection, type NewDocumentVars, type ProjectDocument, type ProjectNotebook } from '@/api/queries/projectContent';
import { useMyTemplatesQuery } from '@/api/queries/projectPickers';
import useTranslation, { readingLocale } from '@/hooks/useTranslation';
import StarterGallery, { type NewChoice, type RealFileKind } from '@/pages/documents/library/StarterGallery';
import { useStartNewFile } from '@/pages/documents/overview/newFile';
import ImportDropArea from '@/pages/documents/library/ImportDropArea';
import { useLibraryLayout, type LibraryLayout } from '@/pages/documents/library/LibraryControls';
import { Menu } from '@/ui/Menu';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { projectErrorText } from '../projectErrorText';
import { Notice, PrimaryButton, ViewerNote, WorkspaceColumn } from '../workspaceUi';
import SectionToolbar from '../SectionToolbar';
import type { RowItem } from '../../frame/ProjectItemRows';
import { useItemPin } from '../../frame/useItemPin';
import ItemViewers from '../ItemViewers';
import { backToLibrary } from './libraryOrigin';
import DocumentPane from '@/pages/documents/project/DocumentPane';
import DocumentsBody from '@/pages/documents/project/DocumentsBody';
import { familyOfRow, FAMILIES, type Family } from '@/pages/documents/overview/families';
import { TypeChips } from '@/pages/documents/overview/OverviewToolbar';
import { useProjectDocumentMenu, useProjectFiles } from '@/pages/documents/project/useProjectDocuments';
import DocumentFolderBar from './DocumentFolderBar';
import { DocumentPicker, NotebookPicker } from './pickers';
import { useDocumentFolderView } from './useDocumentFolderView';
import { canEditContent, canRemoveItem, type ContentTabProps } from './types';
import { useMemberNames } from './useContentActions';
import { useProjectUnread } from '../useProjectUnread';

type Translate = ReturnType<typeof useTranslation>['t'];

/** What "Add a file" offers: the Word, Excel, PowerPoint and PDF files and the pictures the library keeps. */
const PROJECT_FILE_ACCEPT = '.docx,.xlsx,.pptx,.pdf,.png,.jpg,.jpeg,.webp,.gif';

/** What a choice in the gallery files into the project; a notebook is made elsewhere. */
function documentVars(choice: Exclude<NewChoice, { type: 'notebook' }>, t: Translate, locale: string): NewDocumentVars {
    switch (choice.type) {
        case 'page': return { name: t('documents.untitled_page', 'Untitled page'), docType: 'page', reuseBlank: true };
        // The language decides how the new sheet reads typed numbers (1,5 or 1.5).
        case 'spreadsheet': return { name: t('documents.sheet.untitled', 'Untitled spreadsheet'), docType: 'spreadsheet', locale, reuseBlank: true };
        case 'template': return { name: choice.template.name, templateId: choice.template.id };
        case 'deck':
            return choice.starter
                ? { name: choice.starter.name, starterId: choice.starter.id, locale }
                : { name: t('documents.untitled_deck', 'Untitled presentation'), docType: 'presentation', reuseBlank: true };
        default:
            return choice.starter
                ? { name: choice.starter.name, starterId: choice.starter.id, locale }
                : { name: t('documents.untitled', 'Untitled document'), docType: 'document', reuseBlank: true };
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
    // A real file, made with Bee in a chat in this project (Documents' "New" → Word, Excel, PowerPoint, PDF).
    const startFile = useStartNewFile();
    return {
        choose, realFile: (kind: RealFileKind) => { void startFile(kind, { projectId }); }, busy: create.isPending || createNotebook.isPending,
        error: failure ? projectErrorText(t, failure) : null,
        reset: () => { create.reset(); createNotebook.reset(); },
    };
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

/** The type chip a project document answers to: a file by its own family, a Bee Flow kind by what it downloads as. */
const familyOfDoc = (d: ProjectDocument): Family => familyOfRow({ docType: d.docType || 'document', file: d.file });

/** How many of the project's documents and notebooks each type chip holds. */
function familyCounts(documents: ProjectDocument[], notebooks: ProjectNotebook[]): Partial<Record<Family | 'all', number>> {
    const counts: Partial<Record<Family | 'all', number>> = { all: documents.length + notebooks.length };
    for (const d of documents) counts[familyOfDoc(d)] = (counts[familyOfDoc(d)] ?? 0) + 1;
    if (notebooks.length) counts.notebook = notebooks.length;
    return counts;
}

/** "Add a file": the hidden file field and the files it keeps in the project. */
function useFileInput(projectId: string) {
    const files = useProjectFiles(projectId);
    const fileInput = useRef<HTMLInputElement>(null);
    return { files, fileInput };
}

/** Documents and notebooks as the standard rows, filtered by type and search. */
function useDocumentRows({ projectId, documents, notebooks, kind, search, role, me, folders, isUnread }: {
    projectId: string; documents: ProjectDocument[]; notebooks: ProjectNotebook[]; kind: Family | null; search: string; role: ContentTabProps['role'];
    me: string | null; folders: FolderView; isUnread: (id: string) => boolean;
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
        .filter((d) => (kind === null || familyOfDoc(d) === kind) && match(d.name || ''))
        .map((d) => ({
            id: d.id, kind: 'document', title: d.name, docType: d.docType,
            details: [ownerName(d.userId), editedBy(d)], at: d.updatedAt || d.createdAt || null,
            unread: isUnread(d.id), movable: canRemoveItem(role, d.userId, me),
            trailing: <ItemViewers type="document" id={d.id} />,
        }));
    // Folders hold documents only: a folder view lists no notebooks.
    const nbs: RowItem[] = (kind === null || kind === 'notebook') && !folders.current ? notebooks
        .filter((n) => match(n.name || ''))
        .map((n) => ({
            id: n.id, kind: 'notebook', title: n.name || t('documents.notebook.untitled', 'Untitled notebook'),
            details: [ownerName(n.userId)], at: n.lastActivityAt || null, movable: canRemoveItem(role, n.userId, me),
        })) : [];
    return [...docs, ...nbs];
}

function AddButtons({ notebooks, onPick, onImport }: { notebooks: boolean; onPick: (kind: 'document' | 'notebook') => void; onImport: () => void }) {
    const { t } = useTranslation();
    return (
        // One quiet menu beside "New document": two more buttons in two more styles made the row a toolbar of its own.
        <span data-testid="documents-add-existing">
            <Menu label={t('documents_library.project.add_menu', 'Add existing')} icon={FolderInput} button={{ variant: 'secondary', size: 'sm' }} items={[
                { id: 'move-document', label: t('project_frame.move.existing_document', 'Move an existing document here'), icon: FolderInput, onSelect: () => onPick('document') },
                ...(notebooks ? [{ id: 'move-notebook', label: t('project_frame.move.existing_notebook', 'Move a notebook here'), icon: FolderInput, onSelect: () => onPick('notebook') }] : []),
                { id: 'import', label: t('documents_overview.project.add_file', 'Add a file'), icon: FileUp, onSelect: onImport },
            ]} />
        </span>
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

const pickerFromIntent = (canEdit: boolean, intent: ContentTabProps['intent']): 'document' | null => (canEdit && intent === 'add' ? 'document' : null);

/** A document opens in place; a notebook in the notebook pane (not for a reader who may not use notebooks). */
function openRow(r: RowItem, notebooksOn: boolean, onOpenSub: ContentTabProps['onOpenSub'], onOpenTab: ContentTabProps['onOpenTab']) {
    if (r.kind !== 'notebook') onOpenSub(r.id);
    else if (notebooksOn) onOpenTab?.('notebooks', r.id);
}

function Pickers({ projectId, me, picker, items, onClose }: {
    projectId: string; me: string | null; picker: 'document' | 'notebook' | null; items: Array<{ id: string }>; onClose: () => void;
}) {
    const inProject = new Set(items.map((x) => x.id));
    if (picker === 'document') return <DocumentPicker projectId={projectId} open onClose={onClose} inProject={inProject} currentUserId={me} />;
    if (picker === 'notebook') return <NotebookPicker projectId={projectId} open onClose={onClose} inProject={inProject} />;
    return null;
}

/** The project's notebooks; none for a reader who may not use notebooks. */
function useNotebooks(projectId: string, enabled: boolean): ProjectNotebook[] {
    const { items } = useProjectSection<ProjectNotebook>(projectId, 'notebooks');
    return useMemo(() => (enabled ? items : []), [enabled, items]);
}

function DocumentsList({ projectId, project, role, currentUser, onOpenSub, onOpenTab, intent, notebooksEnabled, inLibrary }: DocumentsTabProps) {
    const { t } = useTranslation();
    const canEdit = canEditContent(role);
    const notebooksOn = notebooksEnabled !== false;
    const me = currentUser?.id || null;
    const [search, setSearch] = useState('');
    const [kind, setKind] = useState<Family | null>(null);
    const [createOpen, setCreateOpen] = useState(() => canEdit && intent === 'create');
    const [picker, setPicker] = useState<'document' | 'notebook' | null>(() => pickerFromIntent(canEdit, intent));
    const [layout, setLayout] = useLibraryLayout();
    const section = useProjectSection<ProjectDocument>(projectId, 'documents');
    const unread = useProjectUnread(projectId);
    const pin = useItemPin(projectId, role);
    const items = section.items;
    const notebooks = useNotebooks(projectId, notebooksOn);
    const create = useDocumentCreate(projectId, (doc) => { setCreateOpen(false); onOpenSub(doc.id); }, onOpenTab);
    // Own templates, and whether the reader may make a spreadsheet, are asked only once the gallery is open.
    const mine = useMyTemplatesQuery(createOpen);
    const folders = useDocumentFolderView(projectId, items);
    const rows = useDocumentRows({
        projectId, documents: folders.shown, notebooks, kind, search, role, me, folders, isUnread: (id) => unread.isUnread('document', id),
    });
    const openCreate = () => { create.reset(); setCreateOpen(true); };
    const total = items.length + notebooks.length;
    const open = (r: RowItem) => openRow(r, notebooksOn, onOpenSub, onOpenTab);
    const documents = useProjectDocumentMenu({ projectId, projectName: project.name, role, me, documents: items, notebooks, pin, onOpen: open, onOpenSub });
    const { files, fileInput } = useFileInput(projectId);
    // The empty list has its own "New document": one button that says it, not two.
    const empty = section.status === 'ok' && total === 0;

    return (
        <WorkspaceColumn testId="project-documents-tab">
            <SectionToolbar
                kind="document"
                title={t('project_content.documents_title', 'Documents')}
                headed={!inLibrary}
                count={null}
                search={search} onSearch={total === 0 ? undefined : setSearch}
                searchLabel={t('find.filter.documents', 'Filter documents')}
                primary={canEdit && !empty && <PrimaryButton icon={FilePlus2} onClick={openCreate} testId="documents-new">{t('project_content.documents_new', 'New document')}</PrimaryButton>}
                extras={canEdit && <AddButtons notebooks={notebooksOn} onPick={setPicker} onImport={() => fileInput.current?.click()} />}
                filters={total > 0 && (
                    <>
                        <TypeChips f={{ family: kind, setFamily: setKind }} counts={familyCounts(items, notebooks)} families={FAMILIES.filter((x) => x !== 'notebook' || notebooksOn)} />
                        <LayoutChoice value={layout} onChange={setLayout} />
                    </>
                )}
            />
            {items.length > 0 && <FolderSection folders={folders} total={items.length} canEdit={canEdit} />}
            {!canEdit && <ViewerNote archived={!!project.archivedAt}>{t('project_content.documents_viewer_note', 'You can read the documents in this project. Ask the owner for editor access to add or change them.')}</ViewerNote>}
            <input ref={fileInput} type="file" multiple accept={PROJECT_FILE_ACCEPT} className="hidden" tabIndex={-1} data-testid="project-add-file-input"
                aria-label={t('documents_overview.project.add_file', 'Add a file')}
                onChange={(e) => { const chosen = Array.from(e.target.files ?? []); e.target.value = ''; void files.add(chosen); }} />
            <ImportDropArea enabled={canEdit} onDropFiles={(dropped) => { void files.add(dropped); }}
                dropText={t('documents_overview.project.drop', 'Drop files to keep them in this project')}>
                <DocumentsBody status={section.status} total={total} rows={rows} filtered={!!search.trim() || kind !== null} onRetry={section.refetch}
                    onCreate={canEdit ? openCreate : null} onOpen={open} menuOf={documents.menuOf} pin={pin} layout={layout}
                    onClear={() => { setSearch(''); setKind(null); }}
                    list={{ projectId, me, documents: items, notebooks, onOpenSub }} />
            </ImportDropArea>
            <StarterGallery
                open={createOpen} busy={create.busy} error={create.error}
                onRealFile={(kind) => { setCreateOpen(false); create.realFile(kind); }}
                notebooks={notebooksOn} spreadsheets={mine.data?.spreadsheets === true} templates={mine.data?.templates}
                onChoose={create.choose} onClose={() => setCreateOpen(false)}
            />
            <Pickers projectId={projectId} me={me} picker={picker} items={[...items, ...notebooks]} onClose={() => setPicker(null)} />
            {documents.dialogs}
        </WorkspaceColumn>
    );
}

/** `inLibrary`: shown as a part of the Library, which gives it its heading. */
type DocumentsTabProps = ContentTabProps & { inLibrary?: boolean };

export default function DocumentsTab(props: DocumentsTabProps) {
    if (props.sub) return <DocumentPane projectId={props.projectId} documentId={props.sub} onBack={() => backToLibrary(props)} currentUser={props.currentUser} />;
    return <DocumentsList {...props} />;
}
