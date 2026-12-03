// Studio → Documents: the library. Pages, notebooks, designed documents and
// presentations; templates and reusable sections in their own views; folders,
// categories, the archive with its way back; a gallery to start from; the
// house style. Opening one shows the editor for its kind (DocumentEditor), or,
// for a notebook, the notebook workspace (pages/documents/notebook/detail).
//
// The page is a library page (FRONTEND-REDESIGN 5.5): the page header with
// "New document", "New template" or "New text block" (it follows the tab) and
// a three-dot menu (new folder, import a template file, the house style in
// Studio); one tab level: Documents and Templates (text blocks are a kind of template, a chip there); one toolbar row
// with only the filters that apply to the tab (Documents: filter field, Kind,
// Home, sort, category; Templates: filter field, category, folder; Text blocks:
// filter field, category; on a phone the filter field and one Filter button).
// The folder column shows beside the documents. The pager shows only when the
// list is longer than one page.
// The archive is a choice of the Home filter. Both tabs share the bar that
// files the selected rows (folder, categories).

import type React from 'react';
import { Suspense, useEffect, useState } from 'react';
import useTranslation from '../../hooks/useTranslation';
import { useAskForFocus } from '../../hooks/useWorkFocus';
import { lazy } from '../../utils/lazyWithReload';
import { projectRoutePath } from '../../utils/projectRoutes';
import { projectErrorText } from '../../components/projects/workspace/projectErrorText';
import DocumentEditor from './DocumentEditor';
import HouseStylePanel from './HouseStylePanel';
import { type LibraryRow, type Starter } from './documentQueries';
import FileRowDialog from './library/FileRowDialog';
import LibraryHeader, { ArchiveHeading } from './library/LibraryHeader';
import useFolderDialogs from './library/useFolderDialogs';
import { useLibraryPage, type LibraryPageState } from './library/useLibraryPage';
import { useListProps } from './library/useListProps';
import ImportDropArea from './library/ImportDropArea';
import useDocumentDialogs from './library/useDocumentDialogs';
import useDocumentImport from './library/useDocumentImport';
import FolderSidebar from './library/FolderSidebar';
import useTemplateFile from './library/useTemplateFile';
import { TEMPLATE_FILE_ACCEPT } from '@/api/templateFileApi';
import { BulkBar, LibraryToolbar, useLibraryLayout, type LibraryLayout } from './library/LibraryControls';
import LibraryList, { type LibraryListProps } from './library/LibraryList';
import TemplatesByOutput, { openNewTemplate } from './templates/TemplatesByOutput';
import EncryptionUnlock, { isKeyUnavailable } from './library/EncryptionUnlock';
import StarterGallery, { type NewChoice } from './library/StarterGallery';
import { addCategories } from './library/categoryFiling';
import { useLibraryTypesText } from './library/labels';
import { useTemplateCopy } from './library/useTemplateCopy';
import { useMyTemplatesQuery } from '@/api/queries/projectPickers';
import LibraryPager from './library/LibraryPager';
import { PAGE_SIZE, isNotebookRow, kindOfTab, tabOfKind, type useLibraryFilters, type LibraryKind, type LibraryTab, type NewDocumentInput } from './library/useLibrary';
import { notebookIdOf, notebookRef } from './notebookRef';
import type { FilingResult } from './library/useLibrary';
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
    /** The open item changed; back on the list (null), `search` is the query part of where in the library that is. */
    onDocumentChange?: (id: string | null, search?: string) => void;
    /** The signed-in user as the app holds it (permissions, flags): what a notebook reads. */
    user?: unknown;
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** What a bulk filing that the server partly refused says; null when every row was filed. */
function filingNotice(result: FilingResult, what: 'move' | 'categorise', t: Translate): string | null {
    if (!result.failed.length) return null;
    const counts = { done: result.done.length, total: result.done.length + result.failed.length, failed: result.failed.length };
    return what === 'move'
        ? t('doc_library.bulk_moved_partial', 'Moved {done} of {total}; {failed} could not be moved.', counts)
        : t('doc_library.bulk_categorised_partial', 'Categorised {done} of {total}; {failed} could not be categorised.', counts);
}

/** A document started before and never touched is opened again; a template or text block is always a new one. */
const blankOf = (kind: LibraryKind) => (kind === 'document' ? { reuseBlank: true } : {});

/** What a choice in the gallery creates, in the library view it was made from (an own template is copied instead, useTemplateCopy). */
function newDocumentInput(choice: Exclude<NewChoice, { type: 'notebook' } | { type: 'spreadsheet' } | { type: 'template' }>, view: LibraryKind, t: Translate): Omit<NewDocumentInput, 'locale' | 'folderId'> {
    if (choice.type === 'page') return { name: t('documents.untitled_page', 'Untitled page'), docType: 'page', kind: 'document', reuseBlank: true };
    // A presentation is never a reusable section.
    const deckKind: LibraryKind = view === 'section' ? 'document' : view;
    if (choice.starter) return { name: choice.starter.name, starterId: choice.starter.id, kind: choice.type === 'deck' ? deckKind : view };
    if (choice.type === 'deck') return { name: t('documents.untitled_deck', 'Untitled presentation'), docType: 'presentation', bodyHtml: '', css: '', kind: deckKind, ...blankOf(deckKind) };
    if (view === 'section') return { name: t('documents_library.text_block.untitled', 'Untitled text block'), kind: view };
    return { name: t('documents.untitled', 'Untitled document'), kind: view, ...blankOf(view) };
}

/** Open a project inside the app (the app routes on the URL, like the back button). */
function openProjectInApp(projectId: string) {
    window.history.pushState({ page: 'projects' }, '', projectRoutePath(projectId, 'notebooks'));
    window.dispatchEvent(new PopStateEvent('popstate'));
}

/** The bar that files the selected rows together: move to a folder, add categories or clear them. */
function FilingBar({ p, rows, onArchive }: { p: LibraryPageState; rows: LibraryRow[]; onArchive: (rows: LibraryRow[]) => Promise<void> }) {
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
            onArchive={() => { void onArchive(selectedRows).then(() => p.setSelection([])); }}
            onMove={(folderId) => file({ folderId }, 'move')} onAddCategories={addTo} onClearCategories={() => file({ categories: [] }, 'categorise')} />
    );
}

/** The documents: bulk actions, the cards or rows, the pager. */
function LibraryMain({ p, listProps, layout, onArchive }: { p: LibraryPageState; listProps: LibraryListProps; layout: LibraryLayout; onArchive: (rows: LibraryRow[]) => Promise<void> }) {
    const { f } = p;
    return (
        <div className="min-w-0 space-y-3">
            <FilingBar p={p} rows={listProps.rows} onArchive={onArchive} />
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

/** A built-in template from the Templates view: a document to fill in, filed where the person is. */
function startFromBuiltIn(p: LibraryPageState, starter: Starter, select: (id: string) => void) {
    p.actions.create.mutateAsync({ name: starter.name, starterId: starter.id, kind: 'document', locale: p.locale, folderId: p.f.folderId || undefined })
        .then((doc) => select(doc.id), p.fail);
}

function OpeningNotebook() {
    const { t } = useTranslation();
    return <div className="h-full flex items-center justify-center text-sm text-[var(--text-tertiary)]" role="status">{t('documents.notebook.loading', 'Opening the notebook…')}</div>;
}

export default function DocumentsPage({ mode = 'workspace', initialDocumentId = null, onDocumentChange, user }: DocumentsPageProps) {
    const p = useLibraryPage(user, !initialDocumentId);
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
    const select = (id: string | null) => { setSelectedId(id); if (id) onDocumentChange?.(id); else onDocumentChange?.(null, f.search); };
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
    const importer = useDocumentImport({ folderId: f.folderId || undefined, onOpen: select });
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
        <LibraryView p={p} onOpen={open} onNew={f.kind === 'template' ? openNewTemplate : openGallery} onExport={(row) => { void exportRow(row); }} onUseStarter={(starter) => startFromBuiltIn(p, starter, select)}
            onHouseStyle={mode === 'studio' ? () => setShowHouseStyle(true) : undefined} onImport={pickTemplateFile} importing={importing} importer={importer}>
            <input ref={importInputRef} type="file" accept={TEMPLATE_FILE_ACCEPT} className="hidden" data-testid="documents-import-input"
                onChange={(e) => { void importFile(e.target.files?.[0]); }} />
            <StarterGallery open={galleryOpen} busy={actions.create.isPending || actions.createNotebook.isPending || actions.createSheet.isPending || fromTemplate.isPending}
                notebooks={p.notebooks} spreadsheets={p.spreadsheets} view={f.kind} templates={f.kind === 'document' ? ownTemplates.data?.templates : undefined} onClose={() => setGalleryOpen(false)}
                error={createError ? projectErrorText(t, createError) || createError.message : null}
                onChoose={choose} onSeeTemplates={() => { setGalleryOpen(false); f.setPlace({ kind: 'template', archived: false, folderId: undefined }); }}
                onImportFile={() => { setGalleryOpen(false); importer.pick(); }}
                onImport={f.kind === 'document' ? undefined : () => { setGalleryOpen(false); pickTemplateFile(); }} />
            <EncryptionUnlock open={!!locked} onClose={() => setLocked(null)}
                onUnlocked={() => { const again = locked; setLocked(null); if (again) choose(again); }} />
        </LibraryView>
    );
}

/** The library itself: header, tabs, the one toolbar row, then the documents (with folders once there are any) or the templates. */
function LibraryView({ p, onOpen, onNew, onExport, onUseStarter, onHouseStyle, onImport, importing, importer, children }: {
    p: LibraryPageState; onOpen: (row: LibraryRow) => void; onNew: () => void; onExport: (row: LibraryRow) => void;
    onUseStarter: (starter: Starter) => void; onHouseStyle?: () => void; onImport: () => void; importing: boolean; importer: ReturnType<typeof useDocumentImport>; children: React.ReactNode;
}) {
    const { t, f, actions } = p;
    const typesText = useLibraryTypesText();
    const [fileRow, setFileRow] = useState<LibraryRow | null>(null);
    const [layout, setLayout] = useLibraryLayout();
    const tab: LibraryTab = tabOfKind(f.kind);
    const documents = useDocumentDialogs({ me: p.me.data?.id || null, onCopied: (copy, doc) => onOpen({ ...(doc as LibraryRow), id: copy.id }) });
    const folderDialogs = useFolderDialogs(p);
    const listProps = useListProps(p, documents.acts, { onOpen, onCreate: onNew, onExport, onFile: setFileRow });
    const folders = p.folders.data || [];
    const onTab = (next: LibraryTab) => { f.setCategory(''); f.setFormat(''); f.setVisibility(''); f.setPlace({ kind: kindOfTab(next), archived: false, folderId: undefined }); };
    // The intro says what can be made here, while there is nothing yet.
    const empty = listProps.status === 'ok' && !listProps.rows.length && !listProps.filtered && !f.archived && tab === 'documents';
    // Every category in use, not only those on this page of the list.
    const categories = p.list.data?.categories ?? [...new Set(listProps.rows.flatMap((r) => r.categories || []))].sort((a, b) => a.localeCompare(b));
    // The folder column shows once there is a folder (GUI review 2026-11-30); the first one is made from the page's menu.
    // The archive is one list, not by folder.
    const folderColumn = folders.length > 0 && !f.archived;
    return (
        <LibraryPage className="text-[var(--ui-text)]"
            header={<LibraryHeader p={p} tab={tab} onHouseStyle={onHouseStyle} onNew={onNew} onImport={onImport} onImportFile={importer.pick} onNewFolder={folderDialogs.newHere} importing={importing || importer.importing} />}
            tabs={<Tabs idPrefix="documents" label={t('doc_library.tabs', 'Documents, templates or text blocks')} value={tab} onChange={onTab}
                items={[{ id: 'documents', label: t('documents.library.documents', 'Documents') }, { id: 'templates', label: t('documents.library.templates', 'Templates') }]} />}
            description={empty ? <span data-testid="documents-intro">{typesText({ notebooks: p.notebooks, spreadsheets: p.spreadsheets })}</span> : undefined}>
            <div className="flex flex-col gap-4" data-testid="documents-library">
                <div id={tabPanelId('documents', tab)} role="tabpanel" aria-labelledby={tabId('documents', tab)} className="flex flex-col gap-4">
                    {f.archived && <ArchiveHeading onLeave={() => f.setArchived(false)} />}
                    {/* Only the Documents tab has a folder column: the folders of the Templates tab are a choice of the toolbar. */}
                    <LibraryToolbar f={f} tab={tab} notebooks={p.notebooks} spreadsheets={p.spreadsheets} categories={categories} folders={f.kind === 'template' ? folders : undefined}
                        layout={f.kind === 'template' ? undefined : layout} onLayout={setLayout} />
                    {p.error && <div role="alert" className="flex gap-3 p-3 rounded-xl text-sm border border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--error)_10%,transparent)]"><span className="flex-1">{p.error}</span><button type="button" className="underline" onClick={() => p.setError(null)}>{t('documents.dismiss', 'Dismiss')}</button></div>}
                    {/* The archive is one list of every kind, chosen from the Documents tab. */}
                    <ImportDropArea importer={importer} enabled={tab === 'documents'}>
                    {tab !== 'documents' && !f.archived ? (
                        <>
                            <FilingBar p={p} rows={listProps.rows} onArchive={documents.archiveAll} />
                            <TemplatesByOutput part={f.kind === 'section' ? 'section' : 'template'} list={listProps}
                                locale={p.locale} busy={actions.create.isPending} onUseStarter={onUseStarter} builtInQuery={builtInQuery(f)} layout={layout} />
                            <LibraryPager offset={f.offset} limit={PAGE_SIZE} total={p.list.data?.total} onOffset={f.setOffset} testId="documents-pager" />
                        </>
                    ) : folderColumn ? (
                        <div className="grid gap-6 md:grid-cols-[200px_1fr]">
                            <FolderSidebar folders={folders} folderId={f.folderId} onFolder={f.setFolderId}
                                onDelete={folderDialogs.remove} onRename={folderDialogs.rename} onNew={folderDialogs.newIn} />
                            <LibraryMain p={p} listProps={listProps} layout={layout} onArchive={documents.archiveAll} />
                        </div>
                    ) : <LibraryMain p={p} listProps={listProps} layout={layout} onArchive={documents.archiveAll} />}
                    </ImportDropArea>
                </div>
            </div>
            {documents.dialogs}
            {folderDialogs.dialog}
            {fileRow && (
                <FileRowDialog key={fileRow.id} row={fileRow} folders={folders} suggestions={categories} busy={actions.bulk.isPending} onClose={() => setFileRow(null)}
                    onSave={(patch) => actions.bulk.mutate({ rows: [fileRow], patch }, {
                        onSuccess: (result) => { p.setError(filingNotice(result, 'move', t)); setFileRow(null); },
                        onError: p.fail,
                    })} />
            )}
            {children}
        </LibraryPage>
    );
}
