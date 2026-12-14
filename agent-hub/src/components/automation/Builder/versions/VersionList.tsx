import { useState, type KeyboardEvent } from 'react';
import { Flag, Search, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { VersionRow } from '@/api/queries/automation/versions';
import { groupVersions, shortWhen, versionMeta, versionTitle } from './versionText';

interface Props {
    rows: VersionRow[];
    selectedId: string | null;
    onSelect: (row: VersionRow) => void;
    liveVersion?: number;
    filter: string;
    onFilter: (filter: string) => void;
    milestones: boolean;
    onMilestonesChange: (on: boolean) => void;
}

const PAGE = 60;

function moveSelection(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const root = event.currentTarget.closest('[data-history-rows]');
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-version]'));
    const at = items.indexOf(event.currentTarget);
    const target = { Home: 0, End: items.length - 1, ArrowDown: at + 1, ArrowUp: at - 1 }[event.key];
    event.preventDefault();
    if (target == null || !items[target]) return;
    items[target].focus();
    items[target].click();
}

function HistoryTools({ filter, onFilter, milestones, onMilestonesChange, rows }: Props) {
    const { t } = useTranslation();
    return (
        <div className="shrink-0 flex flex-col gap-3 px-4 py-4 border-b border-[var(--border-default)]">
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-sm text-[var(--text-primary)]">
                    {t('automations.versions.history', 'History')}
                    <span className="ml-2 text-xs tabular-nums text-[var(--text-tertiary)]">{rows.length}</span>
                </h2>
                <button type="button" role="switch" aria-checked={milestones} onClick={() => onMilestonesChange(!milestones)}
                    className="flex items-center gap-2 rounded-md py-1 text-xs text-[var(--text-secondary)] cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]">
                    {t('automations.versions.milestonesOnly', 'Milestones only')}
                    <span aria-hidden="true" className={`relative w-7 h-[17px] rounded-full border border-[var(--border-default)] transition-colors ${
                        milestones ? 'bg-[var(--accent-primary)]' : 'bg-[var(--bg-tertiary)]'}`}>
                        <span className={`absolute top-[2px] size-[11px] rounded-full shadow-sm transition-[left] ${milestones ? 'left-[13px] bg-[var(--accent-primary-fg)]' : 'left-0.5 bg-[var(--text-tertiary)]'}`} />
                    </span>
                </button>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] px-2.5 focus-within:ring-2 focus-within:ring-[var(--accent-primary)]">
                <Search size={15} className="text-[var(--text-tertiary)]" aria-hidden="true" />
                <input type="text" value={filter} onChange={event => onFilter(event.target.value)}
                    aria-label={t('automation_canvas.version_search', 'Search versions')}
                    placeholder={t('automation_canvas.version_search_hint', 'Name, author or version number')}
                    onKeyDown={event => { if (event.key === 'Escape' && filter) { event.stopPropagation(); onFilter(''); } }}
                    className="min-w-0 flex-1 py-2 bg-transparent text-[var(--text-primary)] outline-none" />
                {filter && <button type="button" onClick={() => onFilter('')} className="p-1 text-[var(--text-secondary)] rounded hover:bg-[var(--bg-tertiary)]"
                    aria-label={t('automation_canvas.version_reset', 'Clear search')}><X size={14} /></button>}
            </div>
        </div>
    );
}

export default function VersionList(props: Props) {
    const { rows, selectedId, onSelect, milestones, filter, liveVersion } = props;
    const { t } = useTranslation();
    const [limit, setLimit] = useState(PAGE);
    const end = Math.max(limit, rows.findIndex(r => r.id === selectedId) + 1);
    const groups = groupVersions(rows.slice(0, end), liveVersion);
    const groupLabel = {
        pending: t('automations.versions.group.pending', 'Not live yet'),
        live: t('automations.versions.group.live', 'Live'),
        earlier: t('automations.versions.group.earlier', 'Earlier'),
    };
    return (
        <div className="flex flex-col h-full min-h-0 bg-[var(--bg-card)] text-[13px]">
            <HistoryTools {...props} />
            <div data-history-rows="" key={`${milestones}-${filter}`} className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                {groups.length === 0 && (
                    <div className="px-4 py-6 text-[var(--text-secondary)]" role="status">
                        {filter.trim() ? t('automation_canvas.version_none', 'No versions match your search.')
                            : milestones ? t('automations.versions.noMilestones', 'No named milestones yet. Select a version and give it a name.')
                                : t('automations.versions.empty', 'No saved versions yet.')}
                    </div>
                )}
                {groups.map(g => (
                    <section key={g.key} aria-label={groupLabel[g.key]} className="px-2 pt-4">
                        <div className="px-2 pb-1.5 text-[11px] tracking-[.06em] uppercase font-semibold text-[var(--text-secondary)]">{groupLabel[g.key]}</div>
                        <ul>
                            {g.rows.map(v => (
                                <li key={v.id} className="mb-1">
                                    <VersionListRow row={v} selected={v.id === selectedId} onSelect={onSelect} />
                                </li>
                            ))}
                        </ul>
                    </section>
                ))}
                {rows.length > end && <button type="button" onClick={() => setLimit(end + PAGE)} className="m-3 p-2 rounded-md font-semibold hover:bg-[var(--bg-secondary)]">
                    {t('automation_canvas.version_more', 'Show more versions')}
                </button>}
            </div>
        </div>
    );
}

function VersionListRow({ row, selected, onSelect }: {
    row: VersionRow; selected: boolean; onSelect: (row: VersionRow) => void;
}) {
    const { t } = useTranslation();
    const liveSince = shortWhen(row.liveSince, t);
    const title = versionTitle(row, t);
    const meta = versionMeta(row, t);
    return (
        <button type="button" data-version={row.version} aria-current={selected ? 'true' : undefined}
            tabIndex={selected ? 0 : -1} onClick={() => onSelect(row)} onKeyDown={moveSelection}
            className={`w-full text-left flex flex-col gap-1 px-3 py-2.5 rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${
                selected
                    ? 'bg-[var(--bg-secondary)] border-[var(--border-default)] shadow-[inset_3px_0_0_var(--accent-primary)]'
                    : 'border-transparent hover:bg-[var(--bg-secondary)]'}`}>
            <span className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-semibold tabular-nums text-[var(--text-primary)]">v{row.version}</span>
                {row.name && <Flag size={13} className="text-[var(--warning-ink)]" aria-label={t('automations.versions.milestone', 'Milestone')} />}
                {row.isEditing && !row.isLive && <span className="px-2 py-0.5 rounded-full bg-[var(--bg-card)] border border-[var(--border-default)] text-[11px] font-medium">
                    {t('automations.versions.chip.editing', 'editing')}
                </span>}
                {row.isLive && <span className="px-2 py-0.5 rounded-full bg-[var(--success)]/10 text-[var(--success-ink)] text-[11px] font-semibold">
                    {liveSince
                        ? t('automations.versions.chip.liveSince', 'live since {date}', { date: liveSince })
                        : t('automations.versions.chip.live', 'live')}
                </span>}
            </span>
            <span title={title} className="max-w-full line-clamp-2 wrap-anywhere leading-5 font-medium text-[var(--text-primary)]">{title}</span>
            <span title={meta} className="max-w-full text-xs leading-[18px] wrap-anywhere text-[var(--text-secondary)]">{meta}</span>
        </button>
    );
}
