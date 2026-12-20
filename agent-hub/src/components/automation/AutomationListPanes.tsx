import type { OverviewSession } from '../admin/Studio/AutomationsStudio/AutomationsOverview/useOverviewSession';
import { Braces, ChevronDown, FileJson, PanelLeftClose, PanelLeftOpen, Upload, Wind, Workflow, X } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { SearchField } from '@/ui/fields';
import { modKeyLabel } from '@/utils/platform';
import CreateMenuButton from '../admin/Studio/AutomationsStudio/CreateMenuButton';
import { NewFolderDialog } from '../admin/Studio/AutomationsStudio/AutomationsOverview';
import { readStored, store } from '../admin/Studio/AutomationsStudio/AutomationsOverview/AutomationsOverview.helpers';
import AnchoredMenu from '../shared/AnchoredMenu';
import Modal from '../shared/Modal';
import useContainerWidth from '../shared/useContainerWidth';
import type { AutomationLibrary, AutomationListRow } from './useAutomationLibrary';
import type { AutomationRowProps } from '../admin/Studio/AutomationsStudio/AutomationRow';
import FolderedAutomationList from '../admin/Studio/AutomationsStudio/FolderedAutomationList';
import LibraryLoadFailed from './LibraryLoadFailed';

/** The list the sidebar and the flyout share: loading note, empty note, folders and rows. */
interface AutomationListSectionProps {
    library: AutomationLibrary;
    visibleAutomations: AutomationListRow[];
    visibleStepCount: number;
    canManage: boolean;
    filtering: boolean;
    leading?: React.JSX.Element | null;
    afterFolders?: React.JSX.Element | null;
    rowProps: (a: AutomationListRow) => AutomationRowProps;
}

export function AutomationListSection({ library, visibleAutomations, visibleStepCount, canManage, filtering, rowProps, leading = null, afterFolders = null }: AutomationListSectionProps) {
    const { t } = useTranslation();
    const { automations, folders, automationsLoading, automationsLoadFailed } = library;
    // A failed read with nothing to show is not "No automations yet": say so and offer the read again.
    const loadFailed = automationsLoadFailed && !automationsLoading && automations.length === 0;
    // "No automations yet" only without a filter; with one, "No matches"
    // only when the building blocks have none either.
    const emptyNote = !loadFailed && !automationsLoading && visibleAutomations.length === 0 && (!filtering || visibleStepCount === 0) && (
        <div className="text-xs text-[var(--text-tertiary)] p-4 text-center">
            {filtering ? t('automations.library.noMatches', 'No matches.') : t('automations.library.noAutomations', 'No automations yet.')}
        </div>
    );
    return (
        <>
            {leading}
            {automationsLoading && automations.length === 0 && (
                <div className="text-xs text-[var(--text-tertiary)] p-3">{t('automations.automation_page.loading', 'Loading…')}</div>
            )}
            {loadFailed && <LibraryLoadFailed onRetry={library.fetchAutomations} />}
            {library.foldersLoadFailed && (
                <LibraryLoadFailed onRetry={library.fetchFolders} message={t('automation_library.folders_failed', 'Could not load folders.')} />
            )}
            {emptyNote}
            <FolderedAutomationList
                automations={visibleAutomations}
                folders={folders}
                filtering={filtering}
                canManage={canManage}
                onCreateFolder={library.createFolder}
                onMoveFolder={library.moveFolder}
                onRenameFolder={library.renameFolder}
                onDeleteFolder={library.deleteFolder}
                onMoveToFolder={library.moveToFolder}
                onRestored={library.fetchAutomations}
                rowProps={rowProps}
                afterFolders={afterFolders}
            />
        </>
    );
}

interface SearchProps {
    searchQuery: string;
    setSearchQuery: (query: string) => void;
    onOpenQuickSwitcher?: () => void;
    filterRef?: RefObject<HTMLInputElement | null>;
}

export interface LibraryProps extends SearchProps {
    session?: OverviewSession;
    importAutomationFile: AutomationLibrary['importAutomationFile'];
    onPlus: () => void;
    onNewBlock: (() => void) | null;
    onImportWindmill: (() => void) | null;
    onImportOpenApi?: (() => void) | null;
    onImportWorkflows?: (() => void) | null;
    onCreateFolder: ((name: string) => unknown) | null;
    canCreate: boolean;
    list: ReactNode;
    /** Search must also surface blocks when the list is not pinned. */
    matchingBlocks?: ReactNode;
}

function LibrarySearch({ searchQuery, setSearchQuery, onOpenQuickSwitcher, filterRef, primary = false }: SearchProps & { primary?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="relative w-full">
            <SearchField
                ref={filterRef}
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={primary ? t('automation_library.find', 'Search automations…') : t('automations.automation_page.filter', 'Filter…')}
                label={t('automation_library.search', 'Search automations and building blocks')}
                className={onOpenQuickSwitcher && !searchQuery ? 'pr-16' : ''}
            />
            {onOpenQuickSwitcher && !searchQuery && (
                <button
                    type="button"
                    onClick={onOpenQuickSwitcher}
                    title={t('automations.library.quickSwitch', 'Quick switch')}
                    aria-label={`${t('automations.library.quickSwitch', 'Quick switch')} · ${modKeyLabel()} K`}
                    aria-keyshortcuts="Control+k Meta+k"
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-8 px-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
                >
                    <kbd className="block px-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-primary)] font-sans text-xs leading-5">{modKeyLabel()} K</kbd>
                </button>
            )}
        </div>
    );
}

function ImportMenu({ importAutomationFile, onImportWindmill, onImportOpenApi, onImportWorkflows }: LibraryProps) {
    const { t } = useTranslation();
    const input = useRef<HTMLInputElement>(null);
    const anchor = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const close = useCallback(() => setOpen(false), []);
    const label = t('automations.automation_page.import_an_automation', 'Import an automation');
    const item = 'w-full flex items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]';
    return (
        <>
            <input
                ref={input}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importAutomationFile(file);
                }}
            />
            <button
                ref={anchor}
                type="button"
                title={label}
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                className="inline-flex items-center gap-2 h-9 px-2.5 text-[13px] font-medium rounded-lg border border-[var(--border-default)] hover:bg-[var(--bg-tertiary)] aria-expanded:bg-[var(--bg-tertiary)] text-[var(--text-primary)]"
                onClick={() => setOpen(value => !value)}
            >
                <Upload size={15} aria-hidden="true" />
                <span className="hidden @[77rem]/library:inline">{t('automation_library.import', 'Import')}</span>
                <ChevronDown size={14} className="hidden @[77rem]/library:block" aria-hidden="true" />
            </button>
            <AnchoredMenu anchorRef={anchor} role="menu" aria-label={label} align="right" open={open} onClose={close} className="p-1">
                <button type="button" className={item} role="menuitem" onClick={() => { close(); input.current?.click(); }}>
                    <FileJson size={16} aria-hidden="true" />
                    {t('automation_library.json', 'Import JSON file')}
                </button>
                {onImportOpenApi && (
                    <button type="button" className={item} role="menuitem" onClick={() => { close(); onImportOpenApi(); }}>
                        <Braces size={16} aria-hidden="true" />
                        {t('automation_actions.openapi.menu', 'Import OpenAPI operations')}
                    </button>
                )}
                {onImportWorkflows && (
                    <button type="button" className={item} role="menuitem" onClick={() => { close(); onImportWorkflows(); }}>
                        <Workflow size={16} aria-hidden="true" />
                        {t('automation_actions.workflow.menu', 'Import from n8n or Power Automate')}
                    </button>
                )}
                {onImportWindmill && (
                    <button type="button" className={item} role="menuitem" onClick={() => { close(); onImportWindmill(); }}>
                        <Wind size={16} aria-hidden="true" />
                        {t('automation_import.menu_entry', 'Import from Windmill')}
                    </button>
                )}
            </AnchoredMenu>
        </>
    );
}

const LIBRARY_KEY = 'automationsLibraryPanel';

function useLibraryPanel() {
    const [ref, width] = useContainerWidth();
    const [preference, setPreference] = useState(() => readStored(LIBRARY_KEY, ['open', 'closed'], 'auto'));
    const [drawer, setDrawer] = useState(false);
    const canPin = width === null || width >= 1120;
    // Count the actual Studio pane. With the global navigation open, an
    // extra 288px of duplicate rows costs most laptops their next-run column.
    const pinned = canPin && (preference === 'open' || (preference === 'auto' && (width == null || width >= 1480)));
    const expanded = canPin ? pinned : drawer;
    const toggle = () => {
        if (!canPin) { setDrawer(!drawer); return; }
        const next = pinned ? 'closed' : 'open';
        setPreference(next);
        store(LIBRARY_KEY, next);
        setDrawer(false);
    };
    return { ref, canPin, pinned, drawer, setDrawer, expanded, toggle };
}

/** The library is pinned beside the launcher when it fits. The same list can
 * open in a drawer on a smaller Studio pane, without crowding the workspace. */
export function AutomationHome({ library, tabs, children }: {
    library: LibraryProps;
    tabs: ReactNode;
    children: (search?: ReactNode) => ReactNode;
}) {
    const { t } = useTranslation();
    const { ref, canPin, pinned, drawer, setDrawer, expanded, toggle } = useLibraryPanel();
    const [newFolder, setNewFolder] = useState(false);
    const title = t('automations.library.automations', 'Automations');
    const label = expanded ? t('automation_library.close', 'Hide library') : t('automation_library.open', 'Show library');
    const Icon = expanded ? PanelLeftClose : PanelLeftOpen;
    const search = <LibrarySearch {...library} />;
    const list = (
        <aside aria-label={title} className="flex flex-col w-full min-h-0 h-full bg-[var(--bg-primary)] border-r border-[var(--border-default)]">
            <div className="px-3 py-3">{search}</div>
            <div className="flex-1 overflow-y-auto px-2 pb-3 custom-scrollbar">{library.list}</div>
        </aside>
    );
    return (
        <div ref={ref} className="@container/library flex h-full min-w-0 flex-col">
            <header className="flex items-center flex-wrap gap-y-1 px-3 @[62rem]/library:px-4 border-b border-[var(--border-default)]">
                <div className={`flex items-center gap-2.5 h-[3.875rem] ${pinned ? 'w-[16.875rem]' : 'mr-2'}`}>
                    <button type="button" aria-expanded={expanded} title={label} aria-label={label} onClick={toggle}
                        className="flex items-center justify-center size-9 -ml-1 rounded-lg hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
                        <Icon size={18} aria-hidden="true" />
                    </button>
                    <Workflow size={21} className="hidden @[34rem]/library:block text-[var(--type-trigger)]" aria-hidden="true" />
                    <h1 className="m-0 text-[17px] font-semibold tracking-tight text-[var(--text-primary)]">{title}</h1>
                </div>
                <div className="order-last w-full @[62rem]/library:order-none @[62rem]/library:flex-1 @[62rem]/library:w-auto min-w-0">
                    {tabs}
                </div>
                <div className="ml-auto flex items-center gap-2">
                    {library.canCreate && <ImportMenu {...library} />}
                    <CreateMenuButton
                        variant="label"
                        fullLabel
                        disabled={!library.canCreate}
                        onCreateAutomation={library.onPlus}
                        onCreateBlock={library.onNewBlock}
                        onCreateFolder={library.onCreateFolder ? () => setNewFolder(true) : null}
                        tourAnchor="automation-create"
                        testId="sidebar-create"
                    />
                </div>
            </header>
            <div className="flex flex-1 min-h-0">
                {pinned && <div className="w-[18rem] shrink-0">{list}</div>}
                <div className="flex-1 min-w-0">{children(pinned ? undefined : <LibrarySearch {...library} primary />)}</div>
            </div>
            {!canPin && drawer && (
                <Modal open onClose={() => setDrawer(false)} placement="left" variant="bare" size="auto" label={title} className="w-[21rem] max-w-full">
                    <div className="flex items-center justify-between bg-[var(--bg-primary)] pl-4 pr-2 py-2 text-sm font-semibold">
                        {title}
                        <button type="button" aria-label={label} onClick={() => setDrawer(false)} className="p-2 rounded-lg hover:bg-[var(--bg-tertiary)]">
                            <X size={18} aria-hidden="true" />
                        </button>
                    </div>
                    {list}
                </Modal>
            )}
            {newFolder && library.onCreateFolder && (
                <NewFolderDialog
                    onCreate={name => { setNewFolder(false); library.onCreateFolder?.(name); }}
                    onClose={() => setNewFolder(false)}
                />
            )}
        </div>
    );
}

interface FlyoutProps {
    open: boolean;
    onClose: () => void;
    filterRef: RefObject<HTMLInputElement | null>;
    searchQuery: string;
    setSearchQuery: (query: string) => void;
    onPlus: () => void;
    onNewBlock: (() => void) | null;
    /** The list itself, drawn by the host. */
    children: ReactNode;
}

/**
 * The in-editor way back to the list (BFSF-404): a left slide-over that sits
 * ABOVE the fullscreen canvas and any open NDV (z-[1000]) / mapping-picker
 * (z-[1200]) panel, and below QuickSwitcher's z-[2000]. A left-placement Modal:
 * Escape and the scrim close it, Tab stays in it. The surface is an inner div,
 * so its corners stay square.
 */
export function AutomationFlyout({
    open, onClose, filterRef, searchQuery, setSearchQuery, onPlus, onNewBlock, children,
}: FlyoutProps) {
    const { t } = useTranslation();
    return (
        <Modal
            open={open}
            onClose={onClose}
            placement="left"
            variant="bare"
            size="auto"
            zIndex={1500}
            initialFocus={filterRef}
            label={t('automations.library.automations', 'Automations')}
            className="w-[22rem] max-w-full"
        >
            <div className="flex-1 min-h-0 flex flex-col border-r border-[var(--border-default)] bg-[var(--bg-primary)] shadow-2xl">
                <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                            {t('automations.library.automations', 'Automations')}
                        </span>
                    </div>
                    <div className="flex items-center gap-0.5">
                        {/* The sidebar's split +, also while a building
                            block is open: automations stay the default. */}
                        <CreateMenuButton
                            onCreateAutomation={() => { onClose(); onPlus(); }}
                            onCreateBlock={onNewBlock}
                            testId="flyout-create"
                        />
                        <button
                            onClick={onClose}
                            title={t('automations.automation_page.close', 'Close')}
                            aria-label={t('automations.automation_page.close', 'Close')}
                            className="p-1 rounded-lg hover:bg-[var(--bg-secondary)] text-[var(--text-tertiary)]"
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                <div className="px-3 pt-3">
                    <LibrarySearch filterRef={filterRef} searchQuery={searchQuery} setSearchQuery={setSearchQuery} />
                </div>

                {/* The same list as the sidebar: automations, folders,
                    then the building blocks. */}
                <div className="flex-1 overflow-y-auto p-1.5 mt-1">
                    {children}
                </div>
            </div>
        </Modal>
    );
}
