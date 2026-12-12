import { useState } from 'react';
import { Clock, Database, Workflow, Eraser, Search, Link2, Loader2, Plug, Plus, Rows3, Share2, Table2, Trash2, UserRound } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { isWarehouseTable, tableSourceOf } from './tablesManagerModel';
import type { ModelTable, TableSource } from './tablesManagerModel';
import type { ManagerTab } from './useDataModel';
import useTranslation from '@/hooks/useTranslation';

interface TabBarProps {
    activeTab: ManagerTab;
    onTab: (tab: ManagerTab) => void;
    selected: ModelTable | null;
    selectedSaved: unknown;
    selectedSource: TableSource | null;
}

/** Tabs: Tables ↔ Rows ↔ Relationships ↔ Connectors ↔ People — all over the one model. */
export function ManagerTabBar({ activeTab, onTab, selected, selectedSaved, selectedSource }: TabBarProps) {
    const { t } = useTranslation();
    const managed = isWarehouseTable(selected);
    const layerHint = t('studio_workspace.rows_layer', 'View loaded rows in Sources or Transform.');
    const tabs: Array<{ id: ManagerTab; label: string; Icon: LucideIcon; disabled?: boolean; title?: string }> = [
        { id: 'tables', label: t('studio_apps_tables.manager.tab_tables', 'Tables'), Icon: Table2 },
        {
            id: 'rows',
            label: t('studio_apps_tables.manager.tab_rows', 'Rows'),
            Icon: Rows3,
            disabled: !selectedSaved || !!selectedSource || managed,
            title: managed ? layerHint : selectedSource
                ? t('app_studio.tables.rows_linked_title', 'These rows live in a Studio table — open it there to edit them.')
                : t('studio_apps_tables.manager.rows_unsaved_title', 'Save the table first — until then there is nowhere to keep its rows.'),
        },
        { id: 'relations', label: t('studio_apps_tables.manager.tab_relationships', 'Relationships'), Icon: Share2 },
        { id: 'connectors', label: t('studio_apps_tables.manager.tab_connectors', 'Connectors'), Icon: Plug },
        { id: 'people', label: t('studio_apps_tables.manager.tab_people', 'People'), Icon: UserRound },
    ];
    return (
        <div className="studio-table-tabs mb-3 flex items-center gap-1 border-b border-[var(--border-default)]">
            {tabs.map((tab) => (
                <button
                    key={tab.id}
                    type="button"
                    onClick={() => onTab(tab.id)}
                    disabled={tab.disabled}
                    title={tab.disabled ? tab.title : undefined}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm -mb-px border-b-2 ${tab.disabled ? 'cursor-not-allowed opacity-50' : ''}`}
                    aria-current={activeTab === tab.id ? 'page' : undefined}
                >
                    <tab.Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {tab.label}
                </button>
            ))}
            {activeTab !== 'tables' ? null : managed ? <span className="ml-auto pr-1 text-xs text-[var(--ui-text-muted)]">{layerHint}</span> : selectedSource ? (
                <span className="ml-auto pr-1 text-xs text-[var(--text-tertiary)]">
                    {t('app_studio.tables.rows_linked_hint', 'Rows come from a Studio table.')}
                </span>
            ) : selected && !selectedSaved ? (
                <span className="ml-auto pr-1 text-xs text-[var(--text-tertiary)]">
                    {t('studio_apps_tables.manager.rows_unsaved_hint', 'Save the table to start adding rows.')}
                </span>
            ) : null}
        </div>
    );
}

/** Whether this app may read the organisation's member list. */
export function PeopleTab({ orgMembers, onChange, disabled }: { orgMembers: boolean; onChange: (on: boolean) => void; disabled: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3 py-4 max-w-xl">
            <label className="flex items-start gap-3">
                <input
                    type="checkbox"
                    checked={orgMembers}
                    onChange={(e) => onChange(e.target.checked)}
                    disabled={disabled}
                    className="mt-0.5 accent-[var(--accent-primary)]"
                />
                <span>
                    <span className="block text-sm text-[var(--text-primary)]">
                        {t('studio_apps_tables.manager.people_label', 'Let this app see who is in your organisation')}
                    </span>
                    <span className="block text-xs mt-0.5 text-[var(--text-tertiary)]">
                        {t('studio_apps_tables.manager.people_desc', 'Person fields can then offer your real colleagues, and work assigned to someone is assigned to their account — so “only mine” means them, not a name that happens to match. Anyone who can open this app sees the list.')}
                    </span>
                </span>
            </label>
            <p className="text-xs text-[var(--text-tertiary)]">
                {t('studio_apps_tables.manager.people_note', 'Only names are shared — never e-mail addresses, and never anyone outside your organisation.')}
            </p>
        </div>
    );
}

interface TableListProps {
    tables: ModelTable[];
    selectedId: string | null;
    savedIds: Set<string>;
    onSelect: (id: string) => void;
    onDelete: (id: string) => void;
    onAdd: () => void;
    /** Present only for someone who may start clean: empty one table / all of them. */
    onEmpty?: (id: string) => void;
    onEmptyAll?: () => void;
    /** Tables with a change that waits for the owner of the app (useHeldTables). */
    heldIds?: ReadonlySet<string>;
}

/** A table with a change that waits for the owner: a clock, named for a screen reader. */
function HeldMark() {
    const { t } = useTranslation();
    const label = t('studio_apps_tables.manager.held_mark', 'A change waits for the owner');
    return (
        <span className="inline-flex shrink-0 text-[var(--text-tertiary)]" title={label} data-testid="table-held-mark">
            <Clock className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">{label}</span>
        </span>
    );
}

/** One table in the list, with its kind's icon, badge and delete button. */
function tablePresentation(tbl: ModelTable, isSaved: boolean, onEmpty?: () => void) {
    // The kind decides the icon, the label and — for a linked table — the
    // row's accessible name. A table with its own storage keeps exactly the
    // name it had: that is the existing kind, and it keeps working.
    const src = tableSourceOf(tbl);
    const SourceIcon = tbl.layer === 'raw' ? Database : tbl.layer === 'model' ? Workflow : src ? Link2 : Table2;
    return { icon: <SourceIcon className="h-4 w-4 shrink-0" aria-hidden />, src, canEmpty: !!onEmpty && isSaved && !src && !isWarehouseTable(tbl), canDelete: !isWarehouseTable(tbl) };
}

function TableListRow({ tbl, selected, isSaved, held = false, onSelect, onDelete, onEmpty }: { tbl: ModelTable; selected: boolean; isSaved: boolean; held?: boolean; onSelect: () => void; onDelete: () => void; onEmpty?: () => void }) {
    const { t } = useTranslation();
    const { icon, src, canEmpty, canDelete } = tablePresentation(tbl, isSaved, onEmpty);
    const name = tbl.name || tbl.key;
    return (
        <div className="studio-table-choice group flex items-center gap-1" data-selected={selected}>
            <button
                title={name}
                aria-pressed={selected}
                type="button"
                onClick={onSelect}
                aria-label={src
                    ? t('app_studio.tables.source_row_label', '{name} — linked to a Studio table', { name })
                    : undefined}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm"
            >
                {icon}
                <span className="min-w-0 flex-1">
                    <span className="block truncate">{name}</span>
                    <span aria-hidden className="block truncate text-xs text-[var(--ui-text-muted)]">
                        {tbl.key}{tbl.key ? ' · ' : ''}{tbl.fields?.length || 0}
                    </span>
                </span>
                {held ? <HeldMark /> : null}
                {src ? (
                    <span className="ml-auto shrink-0 text-[9px] uppercase tracking-wide text-[var(--text-tertiary)]">
                        {t('app_studio.tables.source_badge_linked', 'Linked')}
                    </span>
                ) : !isSaved ? (
                    <span className="ml-auto text-[9px] uppercase tracking-wide text-[var(--accent-primary)]">{t('studio_apps_tables.manager.new_badge', 'New')}</span>
                ) : null}
            </button>
            {canEmpty ? (
                <button
                    type="button"
                    aria-label={t('studio_apps_tables.empty.empty_named', 'Empty {name}', { name })}
                    title={t('studio_apps_tables.empty.empty_named', 'Empty {name}', { name })}
                    onClick={onEmpty}
                    className="p-1 rounded opacity-60 hover:opacity-100 focus-visible:opacity-100 hover:bg-[var(--bg-card-hover)] transition-opacity text-[var(--text-secondary)]"
                >
                    <Eraser className="h-3.5 w-3.5" />
                </button>
            ) : null}
            {canDelete && <button
                type="button"
                title={t('studio_apps_tables.manager.delete_named', 'Delete {name}', { name })}
                aria-label={t('studio_apps_tables.manager.delete_named', 'Delete {name}', { name })}
                onClick={onDelete}
                // Always visible. A destructive action hidden behind hover is
                // unreachable by keyboard and by touch, and it is only ever
                // FOUND by hovering something you were not trying to delete.
                // Muted until hover instead — discoverable, not shouty.
                className="p-1 rounded opacity-60 hover:opacity-100 focus-visible:opacity-100 hover:bg-[var(--bg-card-hover)] transition-opacity text-[var(--error)]"
            >
                <Trash2 className="h-3.5 w-3.5" />
            </button>}
        </div>
    );
}

/** The app's tables, left of the designer. */
export function TableList({ tables, selectedId, savedIds, onSelect, onDelete, onAdd, onEmpty, onEmptyAll, heldIds }: TableListProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const match = query.trim().toLocaleLowerCase();
    const shown = tables.filter((t) => [t.name, t.key].some((v) => v?.toLocaleLowerCase().includes(match)));
    return (
        <div className="studio-table-rail">
            <label className="studio-search">
                <Search size={16} aria-hidden />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                    aria-label={t('studio_workspace.table_search', 'Search tables')} placeholder={t('studio_workspace.table_search', 'Search tables')} />
            </label>
            <div className="studio-table-choices">
            {tables.length === 0 ? (
                <p className="px-1 py-2 text-xs text-[var(--text-tertiary)]">
                    {t('studio_apps_tables.manager.no_tables', 'No tables yet. Add one to store records.')}
                </p>
            ) : shown.map((tbl) => (
                <TableListRow key={tbl.id} tbl={tbl} selected={tbl.id === selectedId} isSaved={savedIds.has(tbl.id)} held={!!heldIds?.has(tbl.id)}
                    onSelect={() => onSelect(tbl.id)} onDelete={() => onDelete(tbl.id)} onEmpty={onEmpty ? () => onEmpty(tbl.id) : undefined} />
            ))}
            {query && !shown.length ? <span role="status" className="text-sm">{t('studio_workspace.no_match', 'No matching tables.')}</span> : null}
            </div>
            <button
                type="button"
                onClick={() => { setQuery(''); onAdd(); }}
                className="studio-table-new mt-1 inline-flex items-center gap-1.5 rounded-md border border-dashed px-2 py-1.5 text-xs border-[var(--border-default)] text-[var(--text-secondary)]"
            >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('studio_apps_tables.manager.new_table', 'New table')}
            </button>
            {onEmptyAll && tables.some((tbl) => savedIds.has(tbl.id) && !isWarehouseTable(tbl) && !tableSourceOf(tbl)) ? (
                <button
                    type="button"
                    onClick={onEmptyAll}
                    className="studio-table-empty inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-[var(--error)] hover:bg-[var(--bg-card-hover)]"
                >
                    <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('studio_apps_tables.empty.empty_all', 'Empty all tables')}
                </button>
            ) : null}
        </div>
    );
}

/** The designer's Close and Save buttons. */
export function ManagerFooter({ saving, dirty, onClose, onSave }: { saving: boolean; dirty: boolean; onClose?: () => void; onSave: () => void }) {
    const { t } = useTranslation();
    return (
        <>
            <button
                type="button"
                onClick={() => onClose?.()}
                disabled={saving}
                className="rounded-lg bg-white/5 px-4 py-2 text-sm hover:bg-[var(--bg-card-hover)] disabled:opacity-50 text-[var(--text-primary)]"
            >
                {t('studio_apps_tables.manager.close', 'Close')}
            </button>
            <button
                type="button"
                onClick={onSave}
                disabled={saving || !dirty}
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 bg-[var(--accent-primary)]"
            >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {t('studio_apps_tables.manager.save_changes', 'Save changes')}
            </button>
        </>
    );
}

export function Spinner({ label }: { label: string }) {
    return (
        <div className="flex items-center gap-2 py-10 text-sm justify-center text-[var(--text-tertiary)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {label}
        </div>
    );
}
