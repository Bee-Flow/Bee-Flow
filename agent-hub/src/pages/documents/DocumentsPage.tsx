// Studio → Documents: the library. Pages, notebooks, designed documents and
// presentations; templates and reusable sections in their own views; folders,
// categories, the archive with its way back; a gallery to start from; the
// house style. Opening one shows the editor for its kind (DocumentEditor), or,
// for a notebook, the notebook workspace (pages/documents/notebook/detail).
//
// The page is a library page (FRONTEND-REDESIGN 5.5): the page header with
// "New document", "New template" or "New text block" (it follows the tab) and
// a three-dot menu (new folder, import a template file, the house style in
// Studio); one tab level: Documents, Templates and Text blocks; one toolbar row
// with only the filters that apply to the tab (Documents: filter field, Kind,
// Home, sort, category; Templates: filter field, category, folder; Text blocks:
// filter field, category; on a phone the filter field and one Filter button).
// The folder column shows beside the documents. The pager shows only when the
// list is longer than one page.
// The archive is a choice of the Home filter. Both tabs share the bar that
// files the selected rows (folder, categories).

import { FolderPlus, Plus, Stamp, Upload } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type React from 'react';
import { Suspense, useEffect, useState } from 'react';
import useTranslation, { readingLocale } from '../../hooks/useTranslation';
import { useAskForFocus } from '../../hooks/useWorkFocus';
import { lazy } from '../../utils/lazyWithReload';
import { projectRoutePath } from '../../utils/projectRoutes';
import { projectErrorText } from '../../components/projects/workspace/projectErrorText';
import DocumentEditor from './DocumentEditor';
import HouseStylePanel from './HouseStylePanel';
import { docKeys, useFolders, useLibrary, useSessionUser, type LibraryRow, type Starter } from './documentQueries';
import FileRowDialog from './library/FileRowDialog';
import FolderSidebar from './library/FolderSidebar';
import useTemplateFile from './library/useTemplateFile';
import { TEMPLATE_FILE_ACCEPT } from '@/api/templateFileApi';
import { BulkBar, LibraryToolbar, useLibraryLayout, type LibraryLayout } from './library/LibraryControls';
import LibraryList, { type LibraryListProps } from './library/LibraryList';
import TemplatesView from './library/TemplatesView';
import DocumentSharingDialog from './library/DocumentSharingDialog';
import EncryptionUnlock, { isKeyUnavailable } from './library/EncryptionUnlock';
import StarterGallery, { type NewChoice } from './library/StarterGallery';
import { addCategories } from './library/categoryFiling';
import { useLibraryTypesText } from './library/labels';
import { useTemplateCopy } from './library/useTemplateCopy';
import { useMyTemplatesQuery } from '@/api/queries/projectContent';
import LibraryPager from './library/LibraryPager';
import { PAGE_SIZE, isNotebookRow, kindOfTab, tabOfKind, useLibraryActions, useLibraryFilters, type LibraryKind, type LibraryTab, type NewDocumentInput } from './library/useLibrary';
import { notebookIdOf, notebookRef } from './notebookRef';
import { messageOf } from '../../utils/caughtError';
import { isOrgAdminRole, isPlatformAdmin } from '@/utils/adminAccess';
import type { FilingResult } from './library/useLibrary';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Tabs, tabPanelId, tabId } from '@/ui/Tabs';

// The notebook workspace carries the editor, the sources and the chat: loaded
// only when a notebook is opened.
const NotebookDetail = lazy(() => import('./notebook/detail/NotebookDetail'));

export interface DocumentsPageProps {
    /** Studio exposes organisation management; the member workspace does not. */
    mode?: 'workspace' | 'studio';
    /** The open item: a document id, or `notebook/<id>` for a notebook (notebookRef). */
    initialDocumentId?: string | null;
    onDocumentChange?: (id: string | null) => void;
    /** The signed-in user as the app holds it (permissions, flags): what a notebook reads. */
    user?: unknown;
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** Whether the signed-in user administers the organisation (the server's org_admin permission). */
function isOrgAdminUser(user: unknown): boolean {
    if (!user || typeof user !== 'object') return false;
    const u = user as { isAdmin?: boolean | null; role?: string | null; orgRole?: string | null; permissions?: unknown };
    const perms = Array.isArray(u.permissions) ? u.permissions : [];
    return isPlatformAdmin(u) || isOrgAdminRole(u.orgRole) || perms.includes('org_admin') || perms.includes('all');
}

/** What a bulk filing that the server partly refused says; null when every row was filed. */
function filingNotice(result: FilingResult, what: 'move' | 'categorise', t: Translate): string | null {
    if (!result.failed.length) return null;
    const counts = { done: result.done.length, total: result.done.length + result.failed.length, failed: result.failed.length };
    return what === 'move'
        ? t('doc_library.bulk_moved_partial', 'Moved {done} of {total}; {failed} could not be moved.', counts)
        : t('doc_library.bulk_categorised_partial', 'Categorised {done} of {total}; {failed} could not be categorised.', counts);
}

/** What a choice in the gallery creates, in the library view it was made from (an own template is copied instead, useTemplateCopy). */
function newDocumentInput(choice: Exclude<NewChoice, { type: 'notebook' } | { type: 'spreadsheet' } | { type: 'template' }>, view: LibraryKind, t: Translate): Omit<NewDocumentInput, 'locale' | 'folderId'> {
    if (choice.type === 'page') return { name: t('documents.untitled_page', 'Untitled page'), docType: 'page', kind: 'document' };
    // A presentation is never a reusable section.
    const deckKind: LibraryKind = view === 'section' ? 'document' : view;
    if (choice.starter) return { name: choice.starter.name, starterId: choice.starter.id, kind: choice.type === 'deck' ? deckKind : view };
    if (choice.type === 'deck') return { name: t('documents.untitled_deck', 'Untitled presentation'), docType: 'presentation', bodyHtml: '', css: '', kind: deckKind };
    return { name: t('documents.untitled', 'Untitled document'), kind: view };
}

/** Open a project inside the app (the app routes on the URL, like the back button). */
function openProjectInApp(projectId: string) {
    window.history.pushState({ page: 'projects' }, '', projectRoutePath(projectId, 'notebooks'));
    window.dispatchEvent(new PopStateEvent('popstate'));
}

function useLibraryPage(user: unknown) {
    const { t, locale: preferred, strings } = useTranslation();
    // Templates follow the language on screen, not the stored preference.
    const locale = readingLocale(preferred, strings, ['documents.new.title']);
    const f = useLibraryFilters();
    const list = useLibrary(f.filters);
    const folders = useFolders();
    const actions = useLibraryActions();
    const me = useSessionUser(true);
    const [selection, setSelection] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);
    const fail = (e: unknown) => setError(projectErrorText(t, e) || messageOf(e, t('documents.library.action_failed', 'That did not work. Please try again.')));
    const [prevFilters, setPrevFilters] = useState(f.filters);
    if (prevFilters !== f.filters) {
        setPrevFilters(f.filters);
        setSelection([]);
    }
    // A page that emptied (its last row archived, moved or deleted) steps back
    // to the last page that still has rows, rather than saying the library is empty.
    const settled = list.data && !list.isPlaceholderData ? list.data : null;
    if (settled && !settled.documents.length && f.offset > 0) {
        const last = Math.max(0, Math.floor((settled.total - 1) / PAGE_SIZE) * PAGE_SIZE);
        if (last < f.offset) f.setOffset(last);
    }
    // The assistant made or changed a document in a chat: the list may be stale.
    const qc = useQueryClient();
    useEffect(() => {
        const refresh = () => { qc.invalidateQueries({ queryKey: docKeys.all }); };
        window.addEventListener('beeflow:document-updated', refresh);
        return () => window.removeEventListener('beeflow:document-updated', refresh);
    }, [qc]);
    // Whether this reader may have notebooks: the server answers with the list.
    const notebooks = list.data?.notebooks === true;
    const spreadsheets = list.data?.spreadsheets === true;
    return { t, locale, orgAdmin: isOrgAdminUser(user), f, list, folders, actions, me, selection, setSelection, error, setError, fail, notebooks, spreadsheets, refresh: () => qc.invalidateQueries({ queryKey: docKeys.all }) };
}

function LibraryHeader({ p, tab, onHouseStyle, onNew, onImport, onNewFolder, importing }: {
    p: ReturnType<typeof useLibraryPage>; tab: LibraryTab; onHouseStyle?: () => void; onNew: () => void; onImport: () => void; onNewFolder: () => void; importing: boolean;
}) {
    const { t } = p;
    const more = [
        ...(tab === 'documents' ? [{ id: 'new-folder', label: t('doc_redesign.library.new_folder', 'New folder'), icon: FolderPlus, onSelect: onNewFolder }] : []),
        { id: 'import', label: t('doc_redesign.library.import', 'Import a template file'), icon: Upload, disabled: importing, onSelect: onImport },
        ...(onHouseStyle ? [{ id: 'house-style', label: t('documents.style.button', 'House style'), icon: Stamp, onSelect: onHouseStyle }] : []),
    ];
    return (
        <PageHeader title={t('documents.title', 'Documents')}
            primary={(
                <Button variant="primary" size="sm" icon={Plus} onClick={onNew} data-testid="documents-new">
                    {tab === 'templates' ? t('doc_redesign.templates.new', 'New template') : tab === 'blocks' ? t('doc_redesign.gallery.new_text_block', 'New text block') : t('documents.new_button', 'New document')}
                </Button>
            )}
            more={<Menu items={more} />} />
    );
}

/** Which of the running actions is busy with which row. */
function busyRow(actions: ReturnType<typeof useLibraryActions>): string | null {
    for (const m of [actions.duplicate, actions.archive, actions.unarchive, actions.archiveNotebook, actions.unarchiveNotebook, actions.deleteNotebook]) if (m.isPending) return String(m.variables || '');
    return null;
}

/** What every list of the library gets: its rows, the people, and what a row can do. */
function useListProps(p: ReturnType<typeof useLibraryPage>, { onOpen, onCreate, onExport, onShare, onFile }: {
    onOpen: (row: LibraryRow) => void; onCreate: () => void; onExport: (row: LibraryRow) => void; onShare: (row: LibraryRow) => void; onFile: (row: LibraryRow) => void;
}): LibraryListProps {
    const { f, list, actions } = p;
    const filtered = !!(f.query || f.category || f.visibility || f.format || f.folderId !== undefined);
    const status = list.isError && !list.data ? 'error' : list.isPending ? 'loading' : 'ok';
    return {
        rows: list.data?.documents || [], people: list.data?.people || {}, folders: p.folders.data, currentUserId: p.me.data?.id || null, spreadsheets: p.spreadsheets, orgAdmin: p.orgAdmin,
        status, refreshing: list.isFetching && !list.isPending, view: f.kind,
        archivedView: f.archived, filtered, selection: p.selection, onSelect: p.setSelection, busyId: busyRow(actions),
        onShare, onFile, onOpen, onRetry: () => list.refetch(), onCreate, onExport,
        onDuplicate: (row) => actions.duplicate.mutate(row.id, { onSuccess: (doc) => onOpen({ ...row, id: doc.id }), onError: p.fail }),
        onArchive: (row) => (isNotebookRow(row) ? actions.archiveNotebook : actions.archive).mutateAsync(row.id).catch(p.fail),
        onUnarchive: (row) => (isNotebookRow(row) ? actions.unarchiveNotebook : actions.unarchive).mutate(row.id, { onError: p.fail }),
        onDeleteForGood: (row) => actions.deleteNotebook.mutateAsync(row.id).catch(p.fail),
    };
}

/** The bar that files the selected rows together: move to a folder, add categories or clear them. */
function FilingBar({ p, rows }: { p: ReturnType<typeof useLibraryPage>; rows: LibraryRow[] }) {
    const { actions } = p;
    const selectedRows = rows.filter((r) => p.selection.includes(r.id));
    const filed = (what: 'move' | 'categorise') => (result: FilingResult) => { p.setSelection(result.failed); p.setError(filingNotice(result, what, p.t)); };
    const file = (patch: { folderId?: string | null; categories?: string[] }, what: 'move' | 'categorise') => actions.bulk.mutate({ rows: selectedRows, patch }, {
        onSuccess: filed(what),
        onError: p.fail,
    });
    // Each row keeps its own categories and gets the new ones too.
    const addTo = (added: string[]) => { addCategories(selectedRows, added, (input) => actions.bulk.mutateAsync(input)).then(filed('categorise'), p.fail); };
    return (
        <BulkBar count={selectedRows.length} folders={p.folders.data || []} busy={actions.bulk.isPending} onClear={() => p.setSelection([])}
            onMove={(folderId) => file({ folderId }, 'move')} onAddCategories={addTo} onClearCategories={() => file({ categories: [] }, 'categorise')} />
    );
}

/** The documents: bulk actions, the cards or rows, the pager. */
function LibraryMain({ p, listProps, layout }: { p: ReturnType<typeof useLibraryPage>; listProps: LibraryListProps; layout: LibraryLayout }) {
    const { f } = p;
    return (
        <div className="min-w-0 space-y-3">
            <FilingBar p={p} rows={listProps.rows} />
            <LibraryList {...listProps} layout={layout} />
            <LibraryPager offset={f.offset} limit={PAGE_SIZE} total={p.list.data?.total} onOffset={f.setOffset} testId="documents-pager" />
        </div>
    );
}

/**
 * What the built-in templates are narrowed to: the filter field's text (the built-ins are no rows of
 * the server's list, so they are matched here), or null under any other filter, which they never meet.
 */
function builtInQuery(f: ReturnType<typeof useLibraryFilters>): string | null {
    if (f.category.trim() || f.visibility || f.format || f.folderId !== undefined) return null;
    return f.query.trim();
}

/** "New folder" from the header's menu: the folder column shows once there is one. */
function NewFolderDialog({ open, onClose, onCreate, busy }: { open: boolean; onClose: () => void; onCreate: (name: string) => Promise<unknown>; busy: boolean }) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const save = () => { if (name.trim()) onCreate(name.trim()).then(() => { setName(''); onClose(); }, () => undefined); };
    return (
        <Dialog open={open} onClose={onClose} title={t('doc_redesign.library.new_folder', 'New folder')}
            primary={{ label: t('documents.library.create_folder', 'Create folder'), onClick: save, busy, disabled: !name.trim() }}>
            <form onSubmit={(ev) => { ev.preventDefault(); save(); }}>
                <input value={name} onChange={(ev) => setName(ev.target.value)} maxLength={120}
                    aria-label={t('documents.library.new_folder_name', 'New folder name')} data-testid="documents-new-folder-name"
                    className="h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]" />
            </form>
        </Dialog>
    );
}

/** A built-in template from the Templates view: a document to fill in, filed where the person is. */
function startFromBuiltIn(p: ReturnType<typeof useLibraryPage>, starter: Starter, select: (id: string) => void) {
    p.actions.create.mutateAsync({ name: starter.name, starterId: starter.id, kind: 'document', locale: p.locale, folderId: p.f.folderId || undefined })
        .then((doc) => select(doc.id), p.fail);
}

function OpeningNotebook() {
    const { t } = useTranslation();
    return <div className="h-full flex items-center justify-center text-sm text-[var(--text-tertiary)]" role="status">{t('documents.notebook.loading', 'Opening the notebook…')}</div>;
}

export default function DocumentsPage({ mode = 'workspace', initialDocumentId = null, onDocumentChange, user }: DocumentsPageProps) {
    const p = useLibraryPage(user);
    const { t, f, actions } = p;
    const [selectedId, setSelectedId] = useState<string | null>(initialDocumentId);
    // An open document asks for the whole width: the menu folds to its rail while it is open.
    useAskForFocus(!!selectedId);
    const [showHouseStyle, setShowHouseStyle] = useState(false);
    const [galleryOpen, setGalleryOpen] = useState(false);
    // A choice the server refused for want of an encryption key: made again once unlocked.
    const [locked, setLocked] = useState<NewChoice | null>(null);
    const fromTemplate = useTemplateCopy();
    // The reader's own templates, offered in the documents view once the gallery is open.
    const ownTemplates = useMyTemplatesQuery(galleryOpen && f.kind === 'document');
    useEffect(() => { setSelectedId(initialDocumentId); }, [initialDocumentId]);
    const select = (id: string | null) => { setSelectedId(id); onDocumentChange?.(id); };
    const open = (row: LibraryRow) => select(isNotebookRow(row) ? notebookRef(row.id) : row.id);

    const create = async (choice: NewChoice) => {
        if (choice.type === 'notebook') {
            const nb = await actions.createNotebook.mutateAsync({ name: t('documents.notebook.untitled', 'Untitled notebook'), folderId: f.folderId || undefined });
            setGalleryOpen(false);
            select(notebookRef(nb.id));
            return;
        }
        if (choice.type === 'spreadsheet') {
            const sheet = await actions.createSheet.mutateAsync({ name: t('documents.sheet.untitled', 'Untitled spreadsheet'), folderId: f.folderId || undefined });
            setGalleryOpen(false);
            select(sheet.id);
            return;
        }
        if (choice.type === 'template') {
            const copy = await fromTemplate.mutateAsync({ template: choice.template, folderId: f.folderId || undefined });
            setGalleryOpen(false);
            select(copy.id);
            return;
        }
        const doc = await actions.create.mutateAsync({ ...newDocumentInput(choice, f.kind, t), locale: p.locale, folderId: f.folderId || undefined });
        setGalleryOpen(false);
        select(doc.id);
    };
    const createFailure = actions.create.error || actions.createNotebook.error || actions.createSheet.error || fromTemplate.error;
    // A missing key has its own prompt; it is no error to sit on top of the dialog.
    const createError = isKeyUnavailable(createFailure) ? null : createFailure;
    const choose = (choice: NewChoice) => {
        create(choice).catch((e) => { if (isKeyUnavailable(e)) setLocked(choice); });
    };

    const { inputRef: importInputRef, importing, pick: pickTemplateFile, exportRow, importFile } = useTemplateFile({ folderId: f.folderId || undefined, onImported: (id) => { p.refresh(); select(id); }, onMessage: p.setError });
    const openGallery = () => { actions.create.reset(); actions.createNotebook.reset(); actions.createSheet.reset(); fromTemplate.reset(); setGalleryOpen(true); };

    if (mode === 'studio' && showHouseStyle) return <HouseStylePanel onBack={() => setShowHouseStyle(false)} />;
    const notebookId = notebookIdOf(selectedId);
    if (notebookId) {
        return (
            <Suspense fallback={<OpeningNotebook />}>
                <NotebookDetail key={notebookId} notebookId={notebookId} user={user || p.me.data || null}
                    onBack={() => { select(null); p.refresh(); }} onListChanged={p.refresh} onOpenProject={openProjectInApp} />
            </Suspense>
        );
    }
    if (selectedId) return <DocumentEditor key={selectedId} documentId={selectedId} onBack={() => select(null)} currentUser={p.me.data || null} />;

    return (
        <LibraryView p={p} onOpen={open} onNew={openGallery} onExport={(row) => { void exportRow(row); }} onUseStarter={(starter) => startFromBuiltIn(p, starter, select)}
            onHouseStyle={mode === 'studio' ? () => setShowHouseStyle(true) : undefined} onImport={pickTemplateFile} importing={importing}>
            <input ref={importInputRef} type="file" accept={TEMPLATE_FILE_ACCEPT} className="hidden" data-testid="documents-import-input"
                onChange={(e) => { void importFile(e.target.files?.[0]); }} />
            <StarterGallery open={galleryOpen} busy={actions.create.isPending || actions.createNotebook.isPending || actions.createSheet.isPending || fromTemplate.isPending}
                notebooks={p.notebooks} spreadsheets={p.spreadsheets} view={f.kind} templates={f.kind === 'document' ? ownTemplates.data?.templates : undefined} onClose={() => setGalleryOpen(false)}
                error={createError ? projectErrorText(t, createError) || createError.message : null}
                onChoose={choose} onSeeTemplates={() => { setGalleryOpen(false); f.setArchived(false); f.setKind('template'); }}
                onImport={f.kind === 'document' ? undefined : () => { setGalleryOpen(false); pickTemplateFile(); }} />
            <EncryptionUnlock open={!!locked} onClose={() => setLocked(null)}
                onUnlocked={() => { const again = locked; setLocked(null); if (again) choose(again); }} />
        </LibraryView>
    );
}

/** The library itself: header, tabs, the one toolbar row, then the documents (with folders once there are any) or the templates. */
function LibraryView({ p, onOpen, onNew, onExport, onUseStarter, onHouseStyle, onImport, importing, children }: {
    p: ReturnType<typeof useLibraryPage>; onOpen: (row: LibraryRow) => void; onNew: () => void; onExport: (row: LibraryRow) => void;
    onUseStarter: (starter: Starter) => void; onHouseStyle?: () => void; onImport: () => void; importing: boolean; children: React.ReactNode;
}) {
    const { t, f, actions } = p;
    const typesText = useLibraryTypesText();
    const [sharingRow, setSharingRow] = useState<LibraryRow | null>(null);
    const [newFolder, setNewFolder] = useState(false);
    const [fileRow, setFileRow] = useState<LibraryRow | null>(null);
    const [layout, setLayout] = useLibraryLayout();
    const tab: LibraryTab = tabOfKind(f.kind);
    const listProps = useListProps(p, { onOpen, onCreate: onNew, onExport, onShare: setSharingRow, onFile: setFileRow });
    const folders = p.folders.data || [];
    const onTab = (next: LibraryTab) => { f.setArchived(false); f.setFolderId(undefined); f.setCategory(''); f.setFormat(''); f.setVisibility(''); f.setKind(kindOfTab(next)); };
    // The intro says what can be made here, while there is nothing yet.
    const empty = listProps.status === 'ok' && !listProps.rows.length && !listProps.filtered && !f.archived && tab === 'documents';
    // The category filter offers the categories on the rows shown (and the one chosen).
    const categories = [...new Set(listProps.rows.flatMap((r) => r.categories || []))].sort((a, b) => a.localeCompare(b));
    // The folder column shows once there is a folder (GUI review 2026-11-30); the first one is made from the page's menu.
    const folderColumn = folders.length > 0;
    const createFolder = (name: string) => actions.createFolder.mutateAsync({ name, parentId: f.folderId || null }).catch((e) => { p.fail(e); throw e; });
    return (
        <LibraryPage className="text-[var(--ui-text)]"
            header={<LibraryHeader p={p} tab={tab} onHouseStyle={onHouseStyle} onNew={onNew} onImport={onImport} onNewFolder={() => setNewFolder(true)} importing={importing} />}
            description={empty ? <span data-testid="documents-intro">{typesText({ notebooks: p.notebooks, spreadsheets: p.spreadsheets })}</span> : undefined}>
            <div className="flex flex-col gap-4" data-testid="documents-library">
                <Tabs idPrefix="documents" label={t('doc_library.tabs', 'Documents, templates or text blocks')} value={tab} onChange={onTab}
                    items={[{ id: 'documents', label: t('documents.library.documents', 'Documents') }, { id: 'templates', label: t('documents.library.templates', 'Templates') }, { id: 'blocks', label: t('doc_redesign.text_blocks', 'Text blocks') }]} />
                <div id={tabPanelId('documents', tab)} role="tabpanel" aria-labelledby={tabId('documents', tab)} className="flex flex-col gap-4">
                    {/* Only the Documents tab has a folder column: the folders of the Templates tab are a choice of the toolbar. */}
                    <LibraryToolbar f={f} tab={tab} notebooks={p.notebooks} spreadsheets={p.spreadsheets} categories={categories} folders={tab === 'templates' ? folders : undefined}
                        layout={tab === 'templates' ? undefined : layout} onLayout={setLayout} />
                    {p.error && <div role="alert" className="flex gap-3 p-3 rounded-xl text-sm border border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--error)_10%,transparent)]"><span className="flex-1">{p.error}</span><button type="button" className="underline" onClick={() => p.setError(null)}>{t('documents.dismiss', 'Dismiss')}</button></div>}
                    {/* The archive is one list of every kind, chosen from the Documents tab. */}
                    {tab !== 'documents' && !f.archived ? (
                        <>
                            <FilingBar p={p} rows={listProps.rows} />
                            <TemplatesView part={tab === 'blocks' ? 'section' : 'template'} list={listProps}
                                locale={p.locale} busy={actions.create.isPending} onUseStarter={onUseStarter} builtInQuery={builtInQuery(f)} layout={layout} />
                            <LibraryPager offset={f.offset} limit={PAGE_SIZE} total={p.list.data?.total} onOffset={f.setOffset} testId="documents-pager" />
                        </>
                    ) : folderColumn ? (
                        <div className="grid gap-6 md:grid-cols-[200px_1fr]">
                            <FolderSidebar folders={folders} folderId={f.folderId} onFolder={f.setFolderId}
                                onDelete={(folder) => actions.deleteFolder.mutateAsync(folder.id).catch((e) => { p.fail(e); throw e; })} />
                            <LibraryMain p={p} listProps={listProps} layout={layout} />
                        </div>
                    ) : <LibraryMain p={p} listProps={listProps} layout={layout} />}
                </div>
            </div>
            {sharingRow && <DocumentSharingDialog key={`${sharingRow.docType}:${sharingRow.id}`} row={sharingRow} onClose={() => setSharingRow(null)} />}
            {fileRow && (
                <FileRowDialog key={fileRow.id} row={fileRow} folders={folders} suggestions={categories} busy={actions.bulk.isPending} onClose={() => setFileRow(null)}
                    onSave={(patch) => actions.bulk.mutate({ rows: [fileRow], patch }, {
                        onSuccess: (result) => { p.setError(filingNotice(result, 'move', t)); setFileRow(null); },
                        onError: p.fail,
                    })} />
            )}
            <NewFolderDialog open={newFolder} onClose={() => setNewFolder(false)} onCreate={createFolder} busy={actions.createFolder.isPending} />
            {children}
        </LibraryPage>
    );
}
