import {
    ArrowDownWideNarrow, ArrowUpWideNarrow, Check, ChevronDown, Columns3, FolderTree,
    LayoutGrid, LayoutList, ListFilter, Workflow, X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import FilterPills from '@/components/shared/FilterPills';
import type { PillTone } from '@/components/shared/FilterPills';
import SegmentedControl from '@/components/shared/SegmentedControl';
import { StateMark } from './OverviewBits';
import CreateMenuButton from './CreateMenuButton';
import { GROUPS, SORTS } from './overviewModel';

/** One pill: the value it filters on, its word and how many it lets through. */
export interface PillOption {
    value: string;
    label: string;
    count?: number;
    tone?: PillTone;
}

type TFn = ReturnType<typeof useTranslation>['t'];

const sortLabels = (t: TFn): Record<string, string> => ({
    updated: t('studio_misc.toolbar.sort_updated', 'Recently updated'),
    name: t('studio_misc.toolbar.sort_name', 'Name'),
    lastRun: t('studio_misc.toolbar.sort_last_run', 'Last run'),
    nextRun: t('studio_misc.toolbar.sort_next_run', 'Next run'),
    status: t('studio_misc.toolbar.sort_status', 'Status'),
});
const groupLabels = (t: TFn): Record<string, string> => ({
    none: t('automation_library.ungrouped', 'No grouping'),
    status: t('studio_misc.toolbar.group_status', 'Status'),
    trigger: t('studio_misc.toolbar.group_trigger', 'Trigger'),
    folder: t('studio_misc.toolbar.group_folder', 'Folder'),
});

const viewOptions = (t: TFn) => [
    { value: 'list', label: t('studio_misc.toolbar.view_list', 'List'), icon: <LayoutList size={16} aria-hidden="true" /> },
    { value: 'cards', label: t('studio_misc.toolbar.view_cards', 'Cards'), icon: <LayoutGrid size={16} aria-hidden="true" /> },
    { value: 'board', label: t('studio_misc.toolbar.view_board', 'Board'), icon: <Columns3 size={16} aria-hidden="true" /> },
].map(({ label, ...option }) => ({
    ...option, title: label,
    label: <span className="hidden @[92rem]/overview:inline">{label}</span>,
}));

export interface OverviewToolbarProps {
    search?: ReactNode;
    access?: string;
    onAccess?: (next: string) => void;
    accessOptions?: PillOption[];
    reverse?: boolean;
    /** False for an empty library: the toolbar then only names the page. */
    hasRows: boolean;
    state: string;
    onState: (next: string) => void;
    stateOptions: PillOption[];
    trigger: string;
    onTrigger: (next: string) => void;
    triggerOptions: PillOption[];
    /** Folder pills — only when the library HAS folders to filter by. */
    folder?: string;
    onFolder?: (next: string) => void;
    folderOptions?: PillOption[];
    narrowed: boolean;
    onClear: () => void;
    view: string;
    onView: (next: string) => void;
    sort: string;
    onSort: (next: string) => void;
    groupBy: string;
    onGroup: (next: string) => void;
    onCreate?: (() => void) | null;
    onCreateBlock?: (() => void) | null;
    onCreateFolder?: (() => void) | null;
    canCreate?: boolean;
}

/**
 * The overview's one toolbar: what to show on the left, how to show it on the
 * right. It sits in the same centred column as the list below it, so on an
 * ultrawide screen Sort and New stay above the table they act on.
 */
const pillLayout = '[&_button]:min-h-8 [&_button]:text-xs [&_button]:max-w-full [&_button]:[overflow-wrap:anywhere] [&_button]:hover:bg-[var(--bg-tertiary)]';
const toolButton = 'inline-flex items-center gap-1.5 justify-center h-9 min-w-9 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] aria-expanded:bg-[var(--bg-tertiary)]';

function filterVisibility(props: OverviewToolbarProps) {
    const showTriggers = props.trigger !== 'all' || props.triggerOptions.length > 2;
    const showFolders = (props.folderOptions?.length ?? 0) > 1 && !!props.onFolder;
    const showGroup = props.view === 'board' || (props.view === 'cards' && showFolders);
    return { showTriggers, showFolders, showGroup, separateBar: props.search && props.hasRows };
}

export default function OverviewToolbar(props: OverviewToolbarProps) {
    const { t } = useTranslation();
    const { hasRows, view, sort, groupBy, onCreate, onCreateBlock, onCreateFolder, canCreate = true } = props;
    const { showTriggers, showFolders, showGroup, separateBar } = filterVisibility(props);
    const sortNames = sortLabels(t);
    const stateOptions = props.stateOptions.filter(o => !['running', 'failing'].includes(o.value) || o.count || props.state === o.value);
    if (!hasRows && !onCreate && !props.search) return null;
    return (
        <div className="shrink-0 border-b border-[var(--border-default)]">
            <div className="mx-auto max-w-[110rem] flex flex-wrap items-center gap-x-2 gap-y-2 px-4 @[55rem]/overview:px-6 py-3">
                {props.search && <div className="min-w-[12rem] flex-1 @[42rem]/overview:max-w-md">{props.search}</div>}
                {hasRows ? (
                    <>
                        {!props.search && <StateBar {...props} stateOptions={stateOptions} />}
                        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
                            {props.narrowed && (
                                <button
                                    type="button"
                                    onClick={props.onClear}
                                    title={t('studio_misc.toolbar.clear', 'Clear')}
                                    aria-label={t('studio_misc.toolbar.clear', 'Clear')}
                                    className={toolButton}
                                >
                                    <X size={15} aria-hidden="true" />
                                </button>
                            )}
                            <FilterMenu {...props} showTriggers={showTriggers} showFolders={showFolders} />
                            {showGroup && (
                                <PickerMenu
                                    icon={<FolderTree size={16} aria-hidden="true" />}
                                    value={groupBy}
                                    options={view === 'cards' ? ['none', 'folder'] : GROUPS}
                                    labels={groupLabels(t)}
                                    onChange={props.onGroup}
                                    ariaLabel={t('studio_misc.toolbar.group_by', 'Group automations by')}
                                    testId="automations-overview-group"
                                />
                            )}
                            <PickerMenu
                                icon={props.reverse ? <ArrowUpWideNarrow size={16} aria-hidden="true" /> : <ArrowDownWideNarrow size={16} aria-hidden="true" />}
                                value={sort}
                                options={SORTS}
                                labels={sortNames}
                                onChange={props.onSort}
                                reverse={props.reverse}
                                ariaLabel={t('studio_misc.toolbar.sort_automations', 'Sort automations')}
                                testId="automations-overview-sort"
                            />
                            <SegmentedControl size="sm" value={view} onChange={props.onView} options={viewOptions(t)} ariaLabel={t('studio_misc.toolbar.view', 'View')} />
                        </div>
                    </>
                ) : (
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)] mr-auto">
                        <Workflow size={16} aria-hidden="true" className="text-[var(--type-trigger)]" />
                        {t('studio_misc.toolbar.all_automations', 'All automations')}
                    </span>
                )}
                {onCreate && canCreate && (
                    <CreateMenuButton variant="label" onCreateAutomation={onCreate} onCreateBlock={onCreateBlock} onCreateFolder={onCreateFolder} testId="overview-create" />
                )}
            </div>
            {separateBar && (
                <div className="hidden @[38rem]/overview:flex items-center gap-3 mx-auto max-w-[110rem] px-4 @[55rem]/overview:px-6 pb-2.5">
                    <StateBar {...props} stateOptions={stateOptions} />
                </div>
            )}
        </div>
    );
}

/** Keep the common status filters in reach. Their counts reflect the
 * current search, folder, trigger and ownership filters. */
function StateBar({ state, onState, stateOptions, search }: OverviewToolbarProps) {
    const { t } = useTranslation();
    return (
        <div
            role="group"
            aria-label={t('studio_misc.toolbar.filter_by_state', 'Filter by state')}
            className={`${search ? 'flex' : 'hidden @[54rem]/overview:flex'} flex-1 min-w-0 items-center gap-1 flex-wrap`}
            data-testid="automations-overview-state"
        >
            {stateOptions.map(({ value, label, count }) => (
                <button
                    key={value}
                    type="button"
                    aria-pressed={state === value}
                    onClick={() => onState(value)}
                    data-testid={`automations-overview-state-${value}`}
                    className={`inline-flex items-center shrink-0 gap-1.5 min-h-8 px-2.5 rounded-lg font-medium text-[13px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        state === value
                            ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]/60 hover:text-[var(--text-primary)]'
                    }`}
                >
                    <StateMark state={value} size={13} />
                    {label}
                    {count != null && <span className={`tabular-nums text-xs leading-5 min-w-5 px-1 rounded-md ${
                        state === value ? 'bg-[var(--bg-primary)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                    }`}>{count}</span>}
                </button>
            ))}
        </div>
    );
}

function pickedLabels({ access, accessOptions, state, stateOptions, trigger, triggerOptions, folder, folderOptions }: Pick<OverviewToolbarProps, 'access' | 'accessOptions' | 'state' | 'stateOptions' | 'trigger' | 'triggerOptions' | 'folder' | 'folderOptions'>) {
    return [
        access && access !== 'all' ? accessOptions?.find(o => o.value === access)?.label : null,
        state !== 'all' ? stateOptions.find(o => o.value === state)?.label : null,
        trigger !== 'all' ? triggerOptions.find(o => o.value === trigger)?.label : null,
        folder && folder !== 'all' ? folderOptions?.find(o => o.value === folder)?.label : null,
    ].filter(Boolean);
}

function FilterMenu({ access, accessOptions, onAccess, state, onState, stateOptions, trigger, onTrigger, triggerOptions, folder, onFolder, folderOptions, narrowed, onClear, showTriggers, showFolders }: OverviewToolbarProps & { showTriggers: boolean; showFolders: boolean }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement | null>(null);
    // Only read when showFolders (the parent includes onFolder in that flag).
    const folderValue = folder ?? 'all';
    const onFolderSafe = onFolder ?? (() => {});
    const picked = pickedLabels({ access, accessOptions, state, stateOptions, trigger, triggerOptions, folder, folderOptions });
    const filter = t('automations.overview.filter', 'Filter');
    const heading = 'text-sm font-semibold text-[var(--text-primary)]';
    const panel = useRef<HTMLDivElement>(null);
    const close = useCallback(() => setOpen(false), []);
    useEffect(() => {
        if (!open) return;
        const root = panel.current;
        const anchor = anchorRef.current;
        root?.querySelector('button')?.focus();
        return () => {
            if (document.activeElement === document.body || root?.contains(document.activeElement)) anchor?.focus();
        };
    }, [open]);
    return (
        <>
            <button
                ref={anchorRef}
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-haspopup="dialog"
                aria-expanded={open}
                data-testid="automations-overview-filter"
                title={picked.length ? `${filter} · ${picked.join(' · ')}` : filter}
                className={`${toolButton} px-2.5 border text-[13px] ${
                    narrowed ? 'border-[var(--text-primary)] bg-[var(--bg-tertiary)]' : 'border-[var(--border-default)]'
                }`}
            >
                <ListFilter size={16} aria-hidden="true" />
                <span className="truncate max-w-[8rem] @[72rem]/overview:max-w-[12rem]">{picked.length ? `${filter}: ${picked.join(' · ')}` : filter}</span>
            </button>
            <AnchoredMenu
                open={open}
                onClose={close}
                anchorRef={anchorRef}
                align="right"
                width={400}
                role="dialog"
                aria-label={filter}
                className="p-4 max-w-[calc(100vw-16px)] overflow-y-auto custom-scrollbar"
                data-testid="automations-overview-filter-panel"
                onBlur={event => {
                    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== anchorRef.current) close();
                }}
            >
                <div ref={panel} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                        <span className={heading}>{t('automations.overview.filterState', 'State')}</span>
                        <FilterPills className={pillLayout} value={state} onChange={onState} options={stateOptions} ariaLabel={t('studio_misc.toolbar.filter_by_state', 'Filter by state')} />
                    </div>
                    {onAccess && accessOptions && (
                        <div className="flex flex-col gap-1.5">
                            <span className={heading}>{t('automation_library.access', 'Ownership')}</span>
                            <FilterPills className={pillLayout} testId="automations-overview-access" value={access || 'all'} onChange={onAccess} options={accessOptions} ariaLabel={t('automation_library.access', 'Ownership')} />
                        </div>
                    )}
                    {showTriggers && (
                        <div className="flex flex-col gap-1.5">
                            <span className={heading}>{t('automations.overview.filterTrigger', 'Trigger')}</span>
                            <FilterPills className={pillLayout} testId="automations-overview-trigger" value={trigger} onChange={onTrigger} options={triggerOptions} ariaLabel={t('studio_misc.toolbar.filter_by_trigger', 'Filter by trigger')} />
                        </div>
                    )}
                    {showFolders && (
                        <div className="flex flex-col gap-1.5">
                            <span className={heading}>{t('automations.overview.filterFolder', 'Folder')}</span>
                            <FilterPills className={pillLayout} testId="automations-overview-folder" value={folderValue} onChange={onFolderSafe} options={folderOptions} ariaLabel={t('studio_misc.toolbar.filter_by_folder', 'Filter by folder')} />
                        </div>
                     )}
                    {narrowed && (
                        <button
                            type="button"
                            onClick={() => { onClear(); setOpen(false); }}
                            className="self-start inline-flex items-center gap-1 text-sm text-[var(--text-secondary)] min-h-9 hover:text-[var(--text-primary)] transition"
                        >
                            <X size={11} aria-hidden="true" />
                            {t('automations.overview.clearFilters', 'Clear filters')}
                        </button>
                    )}
                </div>
            </AnchoredMenu>
        </>
    );
}

/** "Sort: Recently updated ▾" — the Skills overview's SortMenu, generalised. */
function PickerMenu({ icon, value, options, labels, onChange, ariaLabel, testId, reverse }: {
    icon: ReactNode;
    reverse?: boolean;
    value: string;
    options: readonly string[];
    labels: Record<string, string>;
    onChange: (next: string) => void;
    ariaLabel: string;
    testId: string;
}) {
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setOpen(false), []);
    const { t } = useTranslation();
    const reverseLabel = t('automation_library.reverse', 'Reverse order');
    const showLabel = reverse === undefined ? 'hidden @[78rem]/overview:inline' : 'hidden @[68rem]/overview:inline';
    const label = [ariaLabel, labels[value], reverse && reverseLabel].filter(Boolean).join(' · ');
    return (
        <div className="relative">
            <button
                ref={anchorRef}
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-haspopup="menu"
                aria-expanded={open}
                data-testid={testId}
                title={label}
                aria-label={label}
                className={`${toolButton} px-2 text-[13px] whitespace-nowrap`}
            >
                {icon}
                <span className={showLabel}>{labels[value]}</span>
                <ChevronDown size={13} aria-hidden="true" className={showLabel} />
            </button>
            <AnchoredMenu
                open={open}
                onClose={close}
                anchorRef={anchorRef}
                align="right"
                minWidth={200}
                role="menu"
                aria-label={ariaLabel}
                className="p-1"
            >
                {options.map((v) => (
                    <button
                        key={v}
                        type="button"
                        role="menuitemradio"
                        aria-checked={v === value}
                        onClick={() => { if (v !== value) onChange(v); close(); }}
                        className={`w-full text-left rounded px-3 py-2 text-sm flex items-center gap-2 transition ${
                            v === value
                                ? 'text-[var(--text-primary)] bg-[var(--bg-tertiary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]'
                        }`}
                    >
                        <Check size={16} aria-hidden="true" className={v === value ? 'opacity-100' : 'opacity-0'} />
                        {labels[v]}
                    </button>
                ))}
                {reverse !== undefined && (
                    <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={reverse}
                        onClick={() => { onChange(value); close(); }}
                        className="w-full text-left mt-1 border-t border-[var(--border-default)] px-3 py-2 text-sm flex items-center gap-2 hover:bg-[var(--bg-tertiary)]"
                    >
                        <Check size={16} aria-hidden="true" className={reverse ? 'opacity-100' : 'opacity-0'} />
                        {reverseLabel}
                    </button>
                )}
            </AnchoredMenu>
        </div>
    );
}
