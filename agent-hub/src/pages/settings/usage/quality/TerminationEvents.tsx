import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileWarning, Paperclip } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import { SearchField, Select } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { isLargeInput, TYPE_ORDER } from '@/utils/terminationsModel';
import type { TerminationRow } from '@/pages/settings/OrgTerminationsPanel.types';
import { fNum, fmtBytes, fmtDuration, fmtTime, shortModel } from '../format';
import { EmptyInline } from '../kit';
import { BADGE, BADGE_WARN, CARD, TABLE, TH as HEAD } from '../kitClasses';
import { TerminationDetail } from './TerminationDetail';
import { typeMeta } from './terminationMeta';

const TH = `${HEAD} pb-2.5`;
const TD = 'border-t border-[var(--ui-border)] px-3 py-3 align-top text-[var(--ui-text)]';

function TypeBadge({ type }: { type: string }) {
    const { t } = useTranslation();
    const Icon = typeMeta(type).icon;
    return (
        <span className={cx(BADGE, 'text-[var(--ui-text)]')}>
            <Icon className="size-3" aria-hidden="true" />{t(`org.terminations_type_${type}`, type)}
        </span>
    );
}

interface EventRowProps {
    row: TerminationRow;
    showTokens: boolean;
    open: boolean;
    colSpan: number;
    onToggle: () => void;
}

function EventRow({ row: r, showTokens, open, colSpan, onToggle }: EventRowProps) {
    const { t, resolvedLocale } = useTranslation();
    return (
        <Fragment>
            <tr>
                <td className={cx(TD, 'whitespace-nowrap !text-[var(--ui-text-muted)]')}>{fmtTime(r.timestamp, resolvedLocale)}</td>
                <td className={TD}>{r.agent_name || r.agent_id || <span className="text-[var(--ui-text-muted)]">—</span>}</td>
                <td className={cx(TD, '!text-[var(--ui-text-muted)]')}>{shortModel(r.model)}</td>
                <td className={TD}>
                    <span className="flex flex-wrap items-center gap-1.5">
                        <TypeBadge type={r.termination_type} />
                        {isLargeInput(r, showTokens) && (
                            <span title={t('org.terminations_large_input_hint', 'Prompt or attachment was unusually large — likely cause of the stop')} className={BADGE_WARN}>
                                <FileWarning className="size-3 text-[var(--ui-warning)]" aria-hidden="true" />{t('org.terminations_large_input', 'Large input')}
                            </span>
                        )}
                    </span>
                </td>
                <td className={cx(TD, 'font-mono', TEXT_XS, !r.error_code && '!text-[var(--ui-text-muted)]')}>{r.error_code || '—'}</td>
                <td className={cx(TD, 'text-right tabular-nums !text-[var(--ui-text-muted)]')}>{r.iteration_count || 0}</td>
                <td className={cx(TD, 'whitespace-nowrap text-right tabular-nums !text-[var(--ui-text-muted)]')}>{fmtDuration(r.duration_ms)}</td>
                {showTokens && (
                    <td className={cx(TD, 'text-right tabular-nums !text-[var(--ui-text-muted)]')}>
                        <span className="inline-flex items-center justify-end gap-1">
                            {r.attachment_count > 0 && <Paperclip title={`${r.attachment_count} · ${fmtBytes(r.attachment_bytes || 0)}`} className="size-3.5 text-[var(--ui-warning)]" />}
                            {fNum(r.total_tokens)}
                        </span>
                    </td>
                )}
                <td className={cx(TD, 'py-1.5 text-right')}>
                    <IconButton
                        icon={open ? ChevronDown : ChevronRight}
                        size="sm"
                        aria-expanded={open}
                        label={t('org.terminations_toggle_details', 'Details for {agent}', { agent: r.agent_name || r.agent_id || r.id })}
                        onClick={onToggle}
                    />
                </td>
            </tr>
            {open && (
                <tr>
                    <td colSpan={colSpan} className="border-t border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-4 py-3">
                        <TerminationDetail row={r} showTokens={showTokens} />
                    </td>
                </tr>
            )}
        </Fragment>
    );
}

export interface TerminationEventsProps {
    rows: TerminationRow[];
    showTokens: boolean;
    /** Seeds the type filter (the error banner's button). */
    filterType: string;
    onFilterType: (type: string) => void;
}

export function TerminationEvents({ rows, showTokens, filterType, onFilterType }: TerminationEventsProps) {
    const { t } = useTranslation();
    const [filterAgent, setFilterAgent] = useState('');
    const [search, setSearch] = useState('');
    const [expanded, setExpanded] = useState<string | null>(null);
    const colSpan = showTokens ? 9 : 8;

    const filtered = useMemo(() => {
        const q = search.toLowerCase();
        return rows.filter(r => (!filterType || r.termination_type === filterType)
            && (!filterAgent || r.agent_id === filterAgent)
            && (!q || [r.agent_name, r.model, r.error_code].some(v => (v || '').toLowerCase().includes(q))));
    }, [rows, filterType, filterAgent, search]);

    const agentOptions = useMemo(() => {
        const seen = new Map<string, string>();
        for (const r of rows) if (r.agent_id && !seen.has(r.agent_id)) seen.set(r.agent_id, r.agent_name || r.agent_id);
        return [...seen.entries()].map(([id, name]) => ({ id, name }));
    }, [rows]);

    return (
        <section aria-label={t('org.terminations_events_title', 'Events')} className={cx(CARD, 'px-3 pb-1 pt-2')}>
            <div className="flex flex-wrap items-center gap-2 px-3 pb-3.5 pt-2.5">
                <SearchField
                    value={search}
                    onChange={setSearch}
                    label={t('org.terminations_search_label', 'Search terminations')}
                    placeholder={t('org.terminations_search_placeholder', 'Search agent / model / error...')}
                    wrapperClassName="flex-[0_1_260px]"
                />
                <Select aria-label={t('org.terminations_all_types', 'All types')} value={filterType} onChange={e => onFilterType(e.target.value)} wrapperClassName="w-[180px]">
                    <option value="">{t('org.terminations_all_types', 'All types')}</option>
                    {TYPE_ORDER.map(tk => <option key={tk} value={tk}>{t(`org.terminations_type_${tk}`, tk)}</option>)}
                </Select>
                <Select aria-label={t('org.terminations_all_agents', 'All agents')} value={filterAgent} onChange={e => setFilterAgent(e.target.value)} wrapperClassName="w-[200px]">
                    <option value="">{t('org.terminations_all_agents', 'All agents')}</option>
                    {agentOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
                <span className={cx('ml-auto tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{filtered.length} {t(filtered.length === 1 ? 'org.terminations_event' : 'org.terminations_events', filtered.length === 1 ? 'event' : 'events')}</span>
            </div>
            {filtered.length === 0 ? <EmptyInline boxed text={t('org.terminations_empty', 'No terminations match the filters')} /> : (
                <div className="overflow-x-auto">
                    <table className={cx(TABLE, 'min-w-[820px]')}>
                        <thead>
                            <tr>
                                <th className={TH}>{t('org.terminations_col_time', 'Time')}</th>
                                <th className={TH}>{t('org.terminations_col_agent', 'Agent')}</th>
                                <th className={TH}>{t('org.terminations_col_model', 'Model')}</th>
                                <th className={TH}>{t('org.terminations_col_type', 'Type')}</th>
                                <th className={TH}>{t('org.terminations_col_error_code', 'Error code')}</th>
                                <th className={`${TH} !text-right`}>{t('org.terminations_col_iter', 'Iter.')}</th>
                                <th className={`${TH} !text-right`}>{t('org.terminations_col_duration', 'Duration')}</th>
                                {showTokens && <th className={`${TH} !text-right`}>{t('org.terminations_col_tokens', 'Tokens')}</th>}
                                <th className={TH}><span className="sr-only">{t('org.terminations_col_details', 'Details')}</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {filtered.map(r => (
                                <EventRow key={r.id} row={r} showTokens={showTokens} open={expanded === r.id} colSpan={colSpan} onToggle={() => setExpanded(expanded === r.id ? null : r.id)} />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

declare module 'lucide-react' {
    // lucide passes `title` through to the <svg> and counts it as an accessible
    // name (hasA11yProp drops aria-hidden for it); its types just leave it out.
    interface LucideProps { title?: string }
}
