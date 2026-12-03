// Studio → Documents: the library. The Documents tab is the overview (overview/DocumentsOverview): every
// document in one list with type chips, places (mine, shared with me, in projects, folders, the archive), period,
// sort, search, list or grid, and a "New" menu (upload a file, from a template, start empty). The Templates tab
// keeps its own toolbar, cards and filing bar. Opening one shows the editor for its kind (DocumentEditor), or, for
// a notebook, the notebook workspace (pages/documents/notebook/detail).

import type React from 'react';
import { Suspense, useEffect, useRef, useState } from 'react';
import useTranslation from '../../hooks/useTranslation';
import { useAskForFocus } from '../../hooks/useWorkFocus';
import { lazy } from '../../utils/lazyWithReload';
import { projectRoutePath } from '../../utils/projectRoutes';
import { projectErrorText } from '../../components/projects/workspace/projectErrorText';
import DocumentEditor from './DocumentEditor';
import HouseStylePanel from './HouseStylePanel';
import { type Folder, type LibraryRow, type Starter } from './documentQueries';
import toast from '@/components/shared/Toast';
import FileRowDialog from './library/FileRowDialog';
import LibraryHeader from './library/LibraryHeader';
import useFolderDialogs from './library/useFolderDialogs';
import { useLibraryPage, type LibraryPageState } from './library/useLibraryPage';
import { useListProps } from './library/useListProps';
import useDocumentDialogs from './library/useDocumentDialogs';
import useTemplateFile from './library/useTemplateFile';
import { TEMPLATE_FILE_ACCEPT } from '@/api/templateFileApi';
import { BulkBar, LibraryToolbar, useLibraryLayout } from './library/LibraryControls';
import type { LibraryListProps } from './library/LibraryList';
import TemplatesByOutput, { openNewTemplate } from './templates/TemplatesByOutput';
import EncryptionUnlock, { isKeyUnavailable } from './library/EncryptionUnlock';
import StarterGallery, { type NewChoice } from './library/StarterGallery';
import { addCategories } from './library/categoryFiling';
import { useTemplateCopy } from './library/useTemplateCopy';
import { useMyTemplatesQuery } from '@/api/queries/projectPickers';
import LibraryPager from './library/LibraryPager';
import { PAGE_SIZE, isNotebookRow, kindOfTab, tabOfKind, type useLibraryFilters, type LibraryKind, type LibraryTab, type NewDocumentInput } from './library/useLibrary';
import { notebookIdOf, notebookRef } from './notebookRef';
import type { FilingResult } from './library/useLibrary';
import DocumentsTab from './overview/DocumentsTab';
import NewMenu, { type NewAction } from './overview/NewMenu';
import { useStartNewFile } from './overview/newFile';
import { useLibraryAbilities } from './overview/useOverviewData';
import { useOverviewFilters, type Place } from './overview/useOverviewFilters';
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

/** What a toast says once one row is filed: where it went, or that the categories are saved. */
function filedText(row: LibraryRow, folderId: string | null, folders: Folder[], t: Translate): string {
    if ((row.folderId || null) === folderId) return t('documents_overview.filed', 'Saved.');
    const folder = folderId ? folders.find((x) => x.id === folderId)?.name ?? '' : t('documents.library.root', 'Not in a folder');
    return t('documents_overview.moved_to', '"{name}" is now in {folder}.', { name: row.name, folder });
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

/** What "New" makes: a template copy (picked in the gallery), a blank text, sheet or notebook, or a designed one. */
function useCreate(p: LibraryPageState, select: (id: string | null) => void, closeGallery: () => void) {
    const { t, f, actions } = p;
    const fromTemplate = useTemplateCopy();
    // A choice the server refused for want of an encryption key: made again once unlocked.
    const [locked, setLocked] = useState<NewChoice | null>(null);
    const folderId = f.folderId || undefined;
    const create = async (choice: NewChoice) => {
        if (choice.type === 'notebook') {
            const nb = await actions.createNotebook.mutateAsync({ name: t('documents.notebook.untitled', 'Untitled notebook'), folderId });
            closeGallery();
            select(notebookRef(nb.id));
            return;
        }
        if (choice.type === 'spreadsheet') {
            const sheet = await actions.createSheet.mutateAsync({ name: t('documents.sheet.untitled', 'Untitled spreadsheet'), folderId });
            closeGallery();
            select(sheet.id);
            return;
        }
        if (choice.type === 'template') {
            const copy = await fromTemplate.mutateAsync({ template: choice.template, folderId });
            closeGallery();
            select(copy.id);
            return;
        }
        const doc = await actions.create.mutateAsync({ ...newDocumentInput(choice, f.kind, t), locale: p.locale, folderId });
        closeGallery();
        select(doc.id);
    };
    const failure = actions.create.error || actions.createNotebook.error || actions.createSheet.error || fromTemplate.error;
    const choose = (choice: NewChoice) => { create(choice).catch((e) => { if (isKeyUnavailable(e)) setLocked(choice); }); };
    const reset = () => { actions.create.reset(); actions.createNotebook.reset(); actions.createSheet.reset(); fromTemplate.reset(); };
    return {
        choose, reset, locked, setLocked,
        busy: actions.create.isPending || actions.createNotebook.isPending || actions.createSheet.isPending || fromTemplate.isPending,
        // A missing key has its own prompt; it is no error to sit on top of the dialog.
        error: isKeyUnavailable(failure) ? null : failure,
    };
}

export default function DocumentsPage({ mode = 'workspace', initialDocumentId = null, onDocumentChange, user }: DocumentsPageProps) {
    const p = useLibraryPage(user, !initialDocumentId);
    const { t, f } = p;
    const [selectedId, setSelectedId] = useState<string | null>(initialDocumentId);
    // An open document asks for the whole width: the menu folds to its rail while it is open.
    useAskForFocus(!!selectedId);
    const [showHouseStyle, setShowHouseStyle] = useState(false);
    // The gallery: every way to start (the Templates tab's "New template"), or only the templates ("From a template").
    const [gallery, setGallery] = useState<'all' | 'templates' | null>(null);
    const abilities = useLibraryAbilities();
    const notebooks = p.notebooks || abilities.notebooks;
    const spreadsheets = p.spreadsheets || abilities.spreadsheets;
    // The reader's own templates, offered in the documents view once the gallery is open.
    const ownTemplates = useMyTemplatesQuery(!!gallery && f.kind === 'document');
    useEffect(() => { setSelectedId(initialDocumentId); }, [initialDocumentId]);
    const select = (id: string | null) => { setSelectedId(id); if (id) onDocumentChange?.(id); else onDocumentChange?.(null, f.search); };
    const open = (row: LibraryRow) => select(isNotebookRow(row) ? notebookRef(row.id) : row.id);
    const made = useCreate(p, select, () => setGallery(null));

    const { inputRef: importInputRef, importing, pick: pickTemplateFile, exportRow, importFile } = useTemplateFile({ folderId: f.folderId || undefined, onImported: (id) => { p.refresh(); select(id); }, onMessage: p.setError });
    const openGallery = (which: 'all' | 'templates') => { made.reset(); setGallery(which); };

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
        <LibraryView p={p} abilities={{ notebooks, spreadsheets }} onOpen={open} onOpenId={select} onGallery={openGallery} onChoose={made.choose} busy={made.busy}
            onExport={(row) => { void exportRow(row); }} onUseStarter={(starter) => startFromBuiltIn(p, starter, select)}
            onHouseStyle={mode === 'studio' ? () => setShowHouseStyle(true) : undefined} onImport={pickTemplateFile} importing={importing}>
            <input ref={importInputRef} type="file" accept={TEMPLATE_FILE_ACCEPT} className="hidden" data-testid="documents-import-input"
                onChange={(e) => { void importFile(e.target.files?.[0]); }} />
            <StarterGallery open={!!gallery} busy={made.busy} templatesOnly={gallery === 'templates'}
                notebooks={notebooks} spreadsheets={spreadsheets} view={f.kind} templates={f.kind === 'document' ? ownTemplates.data?.templates : undefined} onClose={() => setGallery(null)}
                error={made.error ? projectErrorText(t, made.error) || made.error.message : null}
                onChoose={made.choose} onSeeTemplates={() => { setGallery(null); f.setPlace({ kind: 'template', archived: false, folderId: undefined }); }}
                onImport={f.kind === 'document' ? undefined : () => { setGallery(null); pickTemplateFile(); }} />
            <EncryptionUnlock open={!!made.locked} onClose={() => made.setLocked(null)}
                onUnlocked={() => { const again = made.locked; made.setLocked(null); if (again) made.choose(again); }} />
        </LibraryView>
    );
}

interface LibraryViewProps {
    p: LibraryPageState;
    abilities: { notebooks: boolean; spreadsheets: boolean };
    onOpen: (row: LibraryRow) => void;
    onOpenId: (id: string) => void;
    onGallery: (which: 'all' | 'templates') => void;
    onChoose: (choice: NewChoice) => void;
    busy: boolean;
    onExport: (row: LibraryRow) => void;
    onUseStarter: (starter: Starter) => void;
    onHouseStyle?: () => void;
    onImport: () => void;
    importing: boolean;
    children: React.ReactNode;
}

/** The Templates tab: its toolbar, the filing bar, the templates grouped by what they make (TemplatesByOutput) and the pager. */
function TemplatesTab({ p, listProps, documents, onUseStarter }: { p: LibraryPageState; listProps: LibraryListProps; documents: ReturnType<typeof useDocumentDialogs>; onUseStarter: (starter: Starter) => void }) {
    const { f, actions } = p;
    const [layout, setLayout] = useLibraryLayout();
    const folders = p.folders.data || [];
    const categories = p.list.data?.categories ?? [...new Set(listProps.rows.flatMap((r) => r.categories || []))].sort((a, b) => a.localeCompare(b));
    return (
        <>
            <LibraryToolbar f={f} tab="templates" notebooks={p.notebooks} spreadsheets={p.spreadsheets} categories={categories} folders={f.kind === 'template' ? folders : undefined}
                layout={f.kind === 'template' ? undefined : layout} onLayout={setLayout} />
            <FilingBar p={p} rows={listProps.rows} onArchive={documents.archiveAll} />
            <TemplatesByOutput part={f.kind === 'section' ? 'section' : 'template'} list={listProps}
                locale={p.locale} busy={actions.create.isPending} onUseStarter={onUseStarter} builtInQuery={builtInQuery(f)} layout={layout} />
            <LibraryPager offset={f.offset} limit={PAGE_SIZE} total={p.list.data?.total} onOffset={f.setOffset} testId="documents-pager" />
        </>
    );
}

/** The library itself: header, tabs, then the Documents overview or the templates. */
function LibraryView({ p, abilities, onOpen, onOpenId, onGallery, onChoose, busy, onExport, onUseStarter, onHouseStyle, onImport, importing, children }: LibraryViewProps) {
    const { t, f, actions } = p;
    const [fileRow, setFileRow] = useState<LibraryRow | null>(null);
    const overview = useOverviewFilters();
    const [place, setPlace] = useState<Place>('all');
    const uploadRef = useRef<HTMLInputElement>(null);
    const startFile = useStartNewFile();
    const tab: LibraryTab = tabOfKind(f.kind);
    const documents = useDocumentDialogs({ me: p.me.data?.id || null, onCopied: (copy, doc) => onOpen({ ...(doc as LibraryRow), id: copy.id }) });
    const folderDialogs = useFolderDialogs(p);
    const listProps = useListProps(p, documents.acts, { onOpen, onCreate: () => onGallery('all'), onExport, onFile: setFileRow });
    const folders = p.folders.data || [];
    const onTab = (next: LibraryTab) => { f.setCategory(''); f.setFormat(''); f.setVisibility(''); f.setPlace({ kind: kindOfTab(next), archived: false, folderId: undefined }); };
    const onNew = (action: NewAction) => {
        if (action === 'upload') { uploadRef.current?.click(); return; }
        // The whole gallery: the templates, and the Bee Flow kinds (a text, a sheet) that are no longer in this menu.
        if (action === 'template') { onGallery('all'); return; }
        if (action === 'notebook') { onChoose({ type: 'notebook' }); return; }
        if (action === 'folder') { folderDialogs.newHere(); return; }
        if (action === 'existing' || action === 'existing-notebook') return;
        void startFile(action, { folderId: f.folderId || undefined });
    };
    const newMenu = tab === 'documents' ? <NewMenu notebooks={abilities.notebooks} folders busy={busy} onChoose={onNew} /> : undefined;
    return (
        <LibraryPage className="text-[var(--ui-text)]"
            header={<LibraryHeader p={p} tab={tab} onHouseStyle={onHouseStyle} onNew={f.kind === 'template' ? openNewTemplate : () => onGallery('all')} onImport={onImport} importing={importing} newMenu={newMenu} />}
            tabs={<Tabs idPrefix="documents" label={t('doc_library.tabs', 'Documents, templates or text blocks')} value={tab} onChange={onTab}
                items={[{ id: 'documents', label: t('documents.library.documents', 'Documents') }, { id: 'templates', label: t('documents.library.templates', 'Templates') }]} />}>
            <div className="flex flex-col gap-4" data-testid="documents-library">
                <div id={tabPanelId('documents', tab)} role="tabpanel" aria-labelledby={tabId('documents', tab)} className="flex flex-col gap-4">
                    {p.error && <div role="alert" className="flex gap-3 rounded-xl border border-[var(--ui-border-strong)] p-3 text-sm"><span className="flex-1">{p.error}</span><button type="button" className="underline" onClick={() => p.setError(null)}>{t('documents.dismiss', 'Dismiss')}</button></div>}
                    {tab === 'documents' ? (
                        <DocumentsTab p={p} f={overview} place={place} onPlace={setPlace} documents={documents} folderDialogs={folderDialogs}
                            spreadsheets={abilities.spreadsheets} onOpenRow={onOpen} onOpenId={onOpenId} onFile={setFileRow} onExport={onExport}
                            onTemplate={() => onGallery('templates')} uploadRef={uploadRef}
                            filing={(rows) => <FilingBar p={p} rows={rows} onArchive={documents.archiveAll} />} />
                    ) : <TemplatesTab p={p} listProps={listProps} documents={documents} onUseStarter={onUseStarter} />}
                </div>
            </div>
            {documents.dialogs}
            {folderDialogs.dialog}
            {fileRow && (
                <FileRowDialog key={fileRow.id} row={fileRow} folders={folders} suggestions={p.list.data?.categories ?? []} busy={actions.bulk.isPending} onClose={() => setFileRow(null)}
                    onSave={(patch) => actions.bulk.mutate({ rows: [fileRow], patch }, {
                        onSuccess: (result) => { p.setError(filingNotice(result, 'move', t)); if (!result.failed.length) toast.success(filedText(fileRow, patch.folderId, folders, t)); setFileRow(null); },
                        onError: p.fail,
                    })} />
            )}
            {children}
        </LibraryPage>
    );
}
