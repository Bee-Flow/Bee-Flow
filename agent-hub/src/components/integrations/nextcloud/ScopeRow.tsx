import { useState } from 'react';
import { ChevronRight, ChevronDown, Loader2, Folder, FolderOpen } from 'lucide-react';
import { useNcScopeResourcesQuery } from '@/api/queries/integrationsAdmin';
import { Button } from '@/ui/Button';
import { Checkbox, SearchField } from '@/ui/fields';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { TFn, ScopeResource, ScopeEntry, FolderNodeProps, FolderTreePickerProps, ResourcePickerProps, ScopeRowProps } from './NcScopeSection.types';

export const MODE_ALL = 'all';

export const MODE_SELECTED = 'selected';

export const MODE_OFF = 'off';

function scopeWords(t: TFn, entry: ScopeEntry) {
    if (!entry || entry.mode === MODE_ALL) return t('nc_scope.everything', 'Everything');
    if (entry.mode === MODE_OFF) return t('nc_scope.off', 'Off');
    const n = (entry.selected || []).length;
    const label = entry.resource?.label || t('nc_scope.items', 'items');
    if (n === 0) return t('nc_scope.none_selected', 'Nothing selected');
    return `${n} ${label}`;
}

const FolderNode = ({ path, label, depth, selected, onToggle, t }: FolderNodeProps) => {
    const [expanded, setExpanded] = useState(false);
    // null = not fetched
    const childrenQuery = useNcScopeResourcesQuery<ScopeResource>('nextcloud', expanded, path);
    const children: ScopeResource[] | null = childrenQuery.data ?? null;
    const loading = childrenQuery.isFetching;
    const error: string | null = childrenQuery.isError ? (childrenQuery.error.message || t('nc_scope.tree_error', 'Could not load folders')) : null;
    const checked = selected.includes(path);
    // An ancestor selection already covers this folder — show it as
    // implicitly on, so the tree reads like the enforcement behaves.
    const covered = !checked && selected.some((sel: string) => sel === '/' || path === sel || path.startsWith(sel + '/'));

    const expand = () => setExpanded(!expanded);

    return (
        <div>
            <div
                className="flex items-center gap-1.5 py-1 rounded"
                style={{ paddingLeft: `${depth * 20}px` }}
                data-testid={`nc-scope-folder-${path}`}
            >
                <button
                    type="button"
                    onClick={expand}
                    aria-expanded={expanded}
                    aria-label={expanded ? t('nc_scope.collapse', 'Collapse') : t('nc_scope.expand', 'Expand')}
                    className={cx('shrink-0 rounded p-0.5 text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
                >
                    {expanded ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
                </button>
                <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                    <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-[var(--ui-primary)]"
                        checked={checked}
                        ref={el => { if (el) el.indeterminate = !checked && covered; }}
                        onChange={() => onToggle(path)}
                    />
                    {expanded
                        ? <FolderOpen className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                        : <Folder className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />}
                    <span className={cx('truncate text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                </label>
            </div>
            {expanded && (
                <div>
                    {loading && (
                        <p className={cx('py-1 text-[var(--ui-text-muted)]', TEXT_SM)} style={{ paddingLeft: `${(depth + 1) * 20}px` }}>
                            {t('nc_scope.loading', 'Loading…')}
                        </p>
                    )}
                    {error && (
                        <p className={cx('py-1 text-[var(--ui-text-muted)]', TEXT_SM)} style={{ paddingLeft: `${(depth + 1) * 20}px` }}>{error}</p>
                    )}
                    {children && children.length === 0 && !loading && (
                        <p className={cx('py-1 text-[var(--ui-text-muted)]', TEXT_SM)} style={{ paddingLeft: `${(depth + 1) * 20}px` }}>
                            {t('nc_scope.no_subfolders', 'No subfolders')}
                        </p>
                    )}
                    {(children || []).map(c => (
                        <FolderNode key={c.id} path={c.id} label={c.label} depth={depth + 1} selected={selected} onToggle={onToggle} t={t} />
                    ))}
                </div>
            )}
        </div>
    );
};

const FolderTreePicker = ({ selected, onToggle, t }: FolderTreePickerProps) => (
    <div className="max-h-72 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-1.5" data-testid="nc-scope-folder-tree">
        <FolderNode path="/" label={t('nc_scope.all_files_root', 'All files')} depth={0} selected={selected} onToggle={onToggle} t={t} />
    </div>
);

const ResourcePicker = ({ integrationId, resourceLabel, selected, onToggle, t }: ResourcePickerProps) => {
    const resourcesQuery = useNcScopeResourcesQuery<ScopeResource>(integrationId, true);
    const resources: ScopeResource[] | null = resourcesQuery.data ?? null;
    const error: string | null = resourcesQuery.isError ? (resourcesQuery.error.message || t('nc_scope.list_error', 'Could not list resources')) : null;
    const [query, setQuery] = useState('');

    if (error) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{error}</p>;
    if (resources === null) {
        return (
            <p className={cx('m-0 flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t('nc_scope.loading', 'Loading…')}
            </p>
        );
    }

    const q = query.trim().toLowerCase();
    const visible = q ? resources.filter((r) => r.label.toLowerCase().includes(q)) : resources;
    // Selections whose resource no longer exists (deleted calendar, left
    // room) still bind server-side — show them so they can be unticked.
    const orphaned = selected.filter(id => !resources.some((r) => r.id === id));

    return (
        <div data-testid={`nc-scope-picker-${integrationId}`}>
            {resources.length > 8 && (
                <SearchField
                    value={query}
                    onChange={setQuery}
                    label={t('nc_scope.search', 'Search…')}
                    wrapperClassName="mb-2 w-full"
                />
            )}
            <div className="flex max-h-72 flex-col gap-0.5 overflow-auto">
                {visible.length === 0 && (
                    <p className={cx('m-0 py-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('nc_scope.no_matches', 'Nothing found')}
                    </p>
                )}
                {visible.map(r => {
                    const checked = selected.includes(r.id);
                    return (
                        <label
                            key={r.id}
                            className={cx('flex cursor-pointer items-center gap-3 rounded-[var(--ui-radius-md)] px-2 py-1.5', checked ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-hover)]')}
                            data-testid={`nc-scope-resource-${r.id}`}
                        >
                            <Checkbox checked={checked} onChange={() => onToggle(r.id)} />
                            {r.color && <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: r.color }} aria-hidden="true" />}
                            <span className={cx('truncate text-[var(--ui-text)]', TEXT_MD)}>{r.label}</span>
                        </label>
                    );
                })}
                {orphaned.map(id => (
                    <label key={id} className="flex cursor-pointer items-center gap-3 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-hover)]" data-testid={`nc-scope-resource-${id}`}>
                        <Checkbox checked onChange={() => onToggle(id)} />
                        <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_MD)}>
                            {id} · {t('nc_scope.orphaned', 'no longer found')}
                        </span>
                    </label>
                ))}
            </div>
            <p className={cx('m-0 mt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {selected.length === 0
                    ? t('nc_scope.none_hint', 'Nothing selected yet — Bee Flow can reach none of your {items} until you tick some.')
                        .replace('{items}', resourceLabel)
                    : null}
            </p>
        </div>
    );
};

export const ScopeRow = ({ id, entry, last, onModeChange, onSelectionSave, t }: ScopeRowProps) => {
    const [open, setOpen] = useState(false);
    // Selection edits buffer locally; Done persists. Mode changes persist
    // immediately — flipping to Off must not wait behind a picker.
    const [draft, setDraft] = useState(entry.selected || []);
    const [prevSelected, setPrevSelected] = useState(entry.selected);
    if (prevSelected !== entry.selected) {
        setPrevSelected(entry.selected);
        setDraft(entry.selected || []);
    }

    const narrowed = entry.mode !== MODE_ALL;
    const dirty = JSON.stringify(draft) !== JSON.stringify(entry.selected || []);

    const toggleDraft = (rid: string) => {
        setDraft(d => (d.includes(rid) ? d.filter(x => x !== rid) : [...d, rid]));
    };

    return (
        <div className={last ? undefined : 'border-b border-[var(--ui-border)]'}>
            <button
                type="button"
                className={cx('flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
                onClick={() => setOpen(v => !v)}
                aria-expanded={open}
                data-testid={`nc-scope-row-${id}`}
            >
                <span className={cx('min-w-0 flex-1 truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    {entry.name}
                </span>
                {narrowed && (
                    <span
                        className="size-1.5 shrink-0 rounded-full bg-[var(--warning)]"
                        aria-hidden="true"
                        data-testid={`nc-scope-dot-${id}`}
                    />
                )}
                <span className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`nc-scope-words-${id}`}>
                    {scopeWords(t, entry)}
                </span>
                <ChevronRight
                    aria-hidden="true"
                    className={cx('size-4 shrink-0 text-[var(--ui-text-muted)] transition-transform', open && 'rotate-90')}
                />
            </button>

            {open && (
                <div className="flex flex-col gap-3 border-t border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-4 pb-3 pt-2">
                    <SegmentedControl
                        className="self-start"
                        label={t('nc_scope.mode_for', 'Access mode for {name}').replace('{name}', entry.name)}
                        value={entry.mode}
                        onChange={(mode) => onModeChange(id, mode)}
                        options={[
                            { id: MODE_ALL, label: t('nc_scope.mode_all', 'Everything') },
                            ...(entry.scopable ? [{ id: MODE_SELECTED, label: t('nc_scope.mode_selected', 'Only selected') }] : []),
                            { id: MODE_OFF, label: t('nc_scope.mode_off', 'Off') },
                        ]}
                    />
                    {entry.mode === MODE_SELECTED && (
                        <>
                            {id === 'nextcloud'
                                ? <FolderTreePicker selected={draft} onToggle={toggleDraft} t={t} />
                                : <ResourcePicker integrationId={id} resourceLabel={entry.resource?.label || ''} selected={draft} onToggle={toggleDraft} t={t} />}
                            <div className="flex items-center justify-between border-t border-[var(--ui-border)] pt-2">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={draft.length === 0}
                                    onClick={() => setDraft([])}
                                    data-testid={`nc-scope-clear-${id}`}
                                >
                                    {t('nc_scope.clear', 'Clear')}
                                </Button>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    disabled={!dirty}
                                    onClick={() => onSelectionSave(id, draft)}
                                    data-testid={`nc-scope-done-${id}`}
                                >
                                    {t('nc_scope.done', 'Done')}
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
};
