import { CircleAlert, SearchX, Workflow } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { GROUPS, NO_FOLDER, SORTS, TRIGGER_KINDS, VIEWS, accessRows, countFolders, countStates, countTriggers, filterRows, folderLabel, groupRows, sortRows, statusLabelOf, triggerLabelOf } from '../overviewModel';
import OverviewToolbar, { type PillOption } from '../OverviewToolbar';
import { useTranslation } from '@/hooks/useTranslation';
import EmptyState from '@/components/shared/EmptyState';
import Modal from '@/components/shared/Modal';
import type { AutomationsOverviewProps, NewFolderDialogProps } from '../AutomationsOverview.types';
import { VIEW_KEY, SORT_KEY, GROUP_KEY, REVERSE_KEY, FOLDER_GROUP_KEY, COLUMN, readStored, store } from './AutomationsOverview.helpers';
import { useOverviewPage } from './OverviewPages';
import { ListView } from './ListView';
import { BoardView } from './BoardView';
import { useOverviewPosition, useOverviewSession } from './useOverviewSession';
import FirstAutomation from './FirstAutomation';
import { CardsView } from '../OverviewCards';

/**
 * "All automations" — the landing in the right pane when nothing is open.
 *
 * The sidebar is the navigation: one narrow column, folders, a filter box.
 * It answers "where is X". This surface answers the other questions someone
 * asks about a library of forty automations — what is on, what is broken, what
 * runs tonight, what has not run in a month — and it answers them in the
 * shape the person prefers:
 *
 *   list    a sortable table (the Skills "All skills" idiom): one automation per
 *           row, trigger · status · last run · next run · updated in columns
 *           that join as the overview widens (listGrid)
 *   cards   a gallery (the Apps / Datatables idiom): title, description and
 *           the same facts in a card, for the library you browse by name
 *   board   lanes (Live · Paused · Draft, or per trigger kind, or per folder)
 *           so the shape of the library is visible at a glance
 *
 * The view, sort and grouping are per user, per browser (scopedStorage) —
 * presentation, like the sidebar's open folders.
 *
 * ── ONE WIDTH, ITS OWN ───────────────────────────────────────────────
 * Everything here adapts to the overview's own width (`@container/overview`),
 * never the viewport's. A laptop gets fewer columns and quick filters wrap
 * to a second line. On a wide screen the toolbar and table share a maximum
 * width, with room for more cards or wider lanes.
 *
 * ── THE ROWS ARRIVE FILTERED ─────────────────────────────────────────
 * `automations` is what the sidebar's filter box let through, and `query` is
 * that filter — without it this component cannot tell "no automations" from
 * "none match", and the empty-library invitation would show for a typo. The
 * state/trigger pills here narrow further, on top of that.
 *
 * ── ONE MENU ─────────────────────────────────────────────────────────
 * `rowProps(a)` is index.jsx's `makeAutomationRowProps` — the same callbacks
 * the sidebar row gets. The kebab on a row, a card or a board tile opens the
 * menu `automationMenuItems` builds from them, so "Move to folder…" and
 * "Export JSON" are wherever the automation is.
 */

export default function AutomationsOverview({
    session, automations = [], libraryCount = automations.length,
    folders = [],
    query = '',
    onClearQuery, search, matchingBlocks, hasCreateMenu = false,
    loading = false,
    loadFailed = false,
    onRetry = null,
    activeRunIds = null,
    rowProps,
    onCreate = null,
    onExplore,
    onCreateBlock = null,
    onCreateFolder = null,
    canCreate = true,
}: AutomationsOverviewProps) {
    const { t } = useTranslation();
    const [preferredView, setViewState] = useState(() => readStored(VIEW_KEY, VIEWS, 'auto'));
    const view = preferredView === 'auto' ? (libraryCount > 8 ? 'list' : 'cards') : preferredView;
    const [sort, setSortState] = useState(() => readStored(SORT_KEY, SORTS, 'updated'));
    const [groupBy, setGroupState] = useState(() => readStored(GROUP_KEY, GROUPS, 'status'));
    const [reverse, setReverse] = useState(() => readStored(REVERSE_KEY, ['yes', 'no'], 'no') === 'yes');
    const [cardGroup, setCardGroup] = useState(() => readStored(FOLDER_GROUP_KEY, ['none', 'folder'], 'none'));
    const local = useOverviewSession();
    const controls = session ?? local;
    const { state, setState, trigger, setTrigger, folder, setFolder, access, setAccess, position } = controls;
    const accessible = useMemo(() => accessRows(automations, access), [automations, access]);
    const scroller = useOverviewPosition(position);
    // "New folder" opens a small name dialog — the naming input the sidebar
    // hosts inline cannot sit in a toolbar menu.
    const [folderDialogOpen, setFolderDialogOpen] = useState(false);

    const setView = (v: string) => { setViewState(v); store(VIEW_KEY, v); };
    const setSort = (v: string) => {
        const reversed = v === sort && !reverse;
        setReverse(reversed);
        setSortState(v);
        store(REVERSE_KEY, reversed ? 'yes' : 'no');
        store(SORT_KEY, v);
    };
    const setCardsBy = (v: string) => { setCardGroup(v); store(FOLDER_GROUP_KEY, v); };
    const setGroupBy = (v: string) => { setGroupState(v); store(GROUP_KEY, v); };

    // A folder deleted elsewhere (or by the sidebar) must not leave the
    // filter stuck on a lane that no longer exists.
    const effectiveFolder = folder !== 'all' && folder !== NO_FOLDER && !folders.some((f) => f.id === folder) ? 'all' : folder;

    // Each pill row counts over what the OTHER rows let through, so a number
    // on a pill is what clicking it shows.
    const stateCounts = useMemo(
        () => countStates(filterRows(accessible, { trigger, folder: effectiveFolder, folders, activeRunIds }), activeRunIds),
        [accessible, trigger, effectiveFolder, folders, activeRunIds],
    );
    const triggerCounts = useMemo(
        () => countTriggers(filterRows(accessible, { state, folder: effectiveFolder, folders, activeRunIds })),
        [accessible, state, effectiveFolder, folders, activeRunIds],
    );
    const folderCounts = useMemo(
        () => countFolders(filterRows(accessible, { state, trigger, activeRunIds }), folders),
        [accessible, state, trigger, activeRunIds, folders],
    );
    const rows = useMemo(
        () => sortRows(filterRows(accessible, { state, trigger, folder: effectiveFolder, folders, activeRunIds }), sort, reverse),
        [accessible, state, trigger, effectiveFolder, folders, activeRunIds, sort, reverse],
    );
    const lanes = useMemo(
        () => (view === 'board' ? groupRows(rows, groupBy, { folders, t }) : null),
        [view, rows, groupBy, folders, t],
    );

    const { visible, pager } = useOverviewPage({
        session: controls, scroller, rows,
        grouped: view === 'board' || (view === 'cards' && cardGroup === 'folder'),
        queryKey: JSON.stringify([query, state, trigger, effectiveFolder, access, view, sort, reverse, cardGroup]),
    });

    const filtering = String(query || '').trim() !== '';
    const accessCounts = useMemo(() => {
        const other = filterRows(automations, { state, trigger, folder: effectiveFolder, folders, activeRunIds });
        const shared = accessRows(other, 'shared').length;
        return { shared, total: other.length };
    }, [automations, state, trigger, effectiveFolder, folders, activeRunIds]);
    const accessOptions = [
        { value: 'all', label: t('automation_library.everyone', 'All'), count: accessCounts.total },
        { value: 'mine', label: t('automation_library.mine', 'Owned by me'), count: accessCounts.total - accessCounts.shared },
        { value: 'shared', label: t('automation_library.shared', 'Shared with me'), count: accessCounts.shared },
    ];
    const narrowed = access !== 'all' || state !== 'all' || trigger !== 'all' || effectiveFolder !== 'all';
    const clearFilters = () => { setState('all'); setTrigger('all'); setFolder('all'); setAccess('all'); };

    const clearAll = () => { clearFilters(); onClearQuery?.(); };
    const stateOptions: PillOption[] = [
        { value: 'all', label: t('studio_misc.overview.filter_all', 'All'), count: stateCounts.all },
        { value: 'live', label: statusLabelOf('live', t), count: stateCounts.live, tone: 'success' },
        { value: 'paused', label: statusLabelOf('paused', t), count: stateCounts.paused, tone: 'muted' },
        { value: 'draft', label: statusLabelOf('draft', t), count: stateCounts.draft },
        { value: 'failing', label: t('studio_misc.overview.filter_failing', 'Failing'), count: stateCounts.failing, tone: 'error' },
        { value: 'running', label: t('studio_misc.overview.filter_running', 'Running'), count: stateCounts.running },
    ];
    // A trigger kind nobody uses is not a filter worth offering.
    if (stateCounts.waiting || state === 'waiting') {
        stateOptions.push({ value: 'waiting', label: t('automation_library.waiting', 'Waiting'), count: stateCounts.waiting, tone: 'warning' });
    }
    if (stateCounts.pending || state === 'pending') {
        stateOptions.push({ value: 'pending', label: t('automation_library.changes', 'Unpublished changes'), count: stateCounts.pending });
    }
    const triggerOptions = [
        { value: 'all', label: t('studio_misc.overview.filter_any_trigger', 'Any trigger'), count: triggerCounts.all },
        ...[...TRIGGER_KINDS, 'other']
            .filter(k => triggerCounts[k] || trigger === k)
            .map(k => ({ value: k, label: triggerLabelOf(k, t), count: triggerCounts[k] ?? 0 })),
    ];
    // Folders always keep their pill, even at 0 — an empty folder is still a
    // place to file into. Only offered at all when the library HAS folders.
    const folderOptions = folders.length === 0 ? [] : [
        { value: 'all', label: t('studio_misc.overview.filter_any_folder', 'Any folder'), count: folderCounts.all },
        { value: NO_FOLDER, label: t('studio_misc.overview.no_folder', 'No folder'), count: folderCounts[NO_FOLDER] },
        ...folders.map(f => ({ value: f.id, label: folderLabel(folders, f.id) || t('studio_misc.overview.untitled_folder', 'Untitled folder'), count: folderCounts[f.id] })),
    ];

    const blocksOnly = filtering && !narrowed && !loading && !loadFailed && rows.length === 0 && !!matchingBlocks;
    let body: React.JSX.Element;
    if (loading && automations.length === 0) {
        body = <p role="status" className="text-sm text-[var(--text-secondary)] px-4 py-6 m-0">{t('studio_misc.overview.loading', 'Loading…')}</p>;
    } else if (loadFailed && automations.length === 0) {
        body = (
            <div role="alert" className="h-full">
                <EmptyState
                    icon={<Workflow className="w-12 h-12" />}
                    title={t('studio_misc.overview.load_failed_title', 'Could not load your automations')}
                    description={t('studio_misc.overview.load_failed_description', 'Your automations are still there. Check the connection and try again.')}
                    action={onRetry ? { label: t('studio_misc.overview.retry', 'Try again'), onClick: () => { void onRetry(); } } : undefined}
                />
            </div>
        );
    } else if (automations.length === 0 && !filtering) {
        body = <FirstAutomation onCreate={onCreate} onExplore={onExplore} canCreate={canCreate} />;
    } else if (blocksOnly) {
        body = <div className="px-4">{matchingBlocks}</div>;
    } else if (rows.length === 0) {
        body = (
            <div className="px-4 py-12 flex flex-col items-center gap-3 text-center text-sm text-[var(--text-secondary)]">
                <SearchX size={32} aria-hidden="true" />
                <span role="status" className="max-w-prose [overflow-wrap:anywhere]">
                    {filtering && !narrowed
                        ? t('studio_misc.overview.no_match_query', 'No automation matches “{query}”.', { query: query.trim() })
                        : t('studio_misc.overview.no_match_filters', 'Nothing matches these filters.')}
                </span>
                {(narrowed || onClearQuery) && (
                    <button type="button" onClick={clearAll} className="rounded-lg border border-[var(--border-default)] px-3 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]">
                        {t('automation_library.reset', 'Show all automations')}
                    </button>
                )}
            </div>
        );
    } else if (view === 'cards') {
        body = <CardsView batches={controls.batches} filtering={filtering || narrowed} grouped={cardGroup === 'folder'} rows={visible} folders={folders} rowProps={rowProps} activeRunIds={activeRunIds} column={COLUMN} />;
    } else if (view === 'board') {
        body = <BoardView batches={controls.batches} lanes={lanes} groupBy={groupBy} rowProps={rowProps} activeRunIds={activeRunIds} />;
    } else {
        body = <ListView scheduled={sort === 'nextRun' || rows.some(a => a.isActive && !!a.nextRunAt)} rows={visible} rowProps={rowProps} activeRunIds={activeRunIds} sort={sort} reverse={reverse} onSort={setSort} />;
    }

    return (
        <div className="@container/overview h-full flex flex-col min-h-0 bg-[var(--bg-primary)]" data-testid="automations-overview" data-view={view}>
            <OverviewToolbar
                hasRows={automations.length > 0 || filtering}
                search={search}
                access={access}
                onAccess={setAccess}
                accessOptions={accessOptions}
                reverse={reverse}
                state={state}
                onState={setState}
                stateOptions={stateOptions}
                trigger={trigger}
                onTrigger={setTrigger}
                triggerOptions={triggerOptions}
                folder={effectiveFolder}
                onFolder={setFolder}
                folderOptions={folderOptions}
                narrowed={narrowed}
                onClear={clearFilters}
                view={view}
                onView={setView}
                sort={sort}
                onSort={setSort}
                groupBy={view === 'cards' ? cardGroup : groupBy}
                onGroup={view === 'cards' ? setCardsBy : setGroupBy}
                onCreate={hasCreateMenu ? null : onCreate}
                onCreateBlock={onCreateBlock}
                onCreateFolder={onCreateFolder ? () => setFolderDialogOpen(true) : null}
                canCreate={canCreate}
            />

            {loadFailed && automations.length > 0 && (
                <div role="alert" className="px-4 py-2 flex items-center gap-2 text-sm text-[var(--warning-ink)] bg-[var(--warning)]/10">
                    <CircleAlert size={16} aria-hidden="true" />
                    {t('automation_library.stale', 'Could not refresh. These results may be out of date.')}
                    {onRetry && <button type="button" className="underline" onClick={onRetry}>{t('studio_misc.overview.retry', 'Try again')}</button>}
                </div>
            )}
            {matchingBlocks && !blocksOnly && (
                <div className="max-h-[30%] overflow-y-auto px-4 pb-2 border-b border-[var(--border-default)]">
                    {matchingBlocks}
                </div>
            )}
            <div ref={scroller} className={`flex-1 min-h-0 ${view === 'board' && rows.length ? 'overflow-hidden' : 'overflow-auto'} ${view === 'cards' ? 'bg-[var(--bg-tertiary)]/30' : ''}`}>
                {body}
            </div>
            {pager}
            {folderDialogOpen && (
                <NewFolderDialog
                    onCreate={(name) => { setFolderDialogOpen(false); onCreateFolder?.(name); }}
                    onClose={() => setFolderDialogOpen(false)}
                />
            )}
        </div>
    );
}

export function NewFolderDialog({ onCreate, onClose }: NewFolderDialogProps) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const commit = () => { if (name.trim()) onCreate(name); };
    return (
        <Modal open onClose={onClose} size="sm" label={t('automations.library.newFolder', 'New folder')}>
            <form
                onSubmit={(e) => { e.preventDefault(); commit(); }}
                className="flex flex-col gap-3"
            >
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {t('automations.library.newFolder', 'New folder')}
                </span>
                <input
                    autoFocus
                    value={name}
                    aria-label={t('automations.library.folderName', 'Folder name')}
                    placeholder={t('automations.library.folderName', 'Folder name')}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
                    className="bg-[var(--bg-primary)] border border-[var(--border-default)] rounded-md px-2.5 py-1.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
                />
                <div className="flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-3 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition"
                    >
                        {t('automations.library.cancel', 'Cancel')}
                    </button>
                    <button
                        type="submit"
                        disabled={!name.trim()}
                        className="px-3 py-1.5 rounded-md text-xs font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] transition disabled:opacity-50"
                    >
                        {t('automations.library.createFolder', 'Create folder')}
                    </button>
                </div>
            </form>
        </Modal>
    );
}
