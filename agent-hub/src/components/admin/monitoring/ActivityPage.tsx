import { useState, useMemo } from 'react';
import { ChevronRight, Cpu, Activity } from 'lucide-react';
import DataTable, { TableCell, TableRow, TABLE_FOLDED_ONLY, type TableColumn } from '@/components/shared/DataTable';
import Pager from '@/components/shared/Pager';
import { CHIP } from '@/components/mcpLibrary/ui';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { fmt, fmtCost, fmtDuration, shortModel, Empty, getSourceDetails, type UsageRecord } from './shared';
import { agentTypeName, callName, sourceName } from './shared/callLabels';
import { FilterRow, SearchField, SelectField } from './shared/FilterControls';

/**
 * When the call was made. The ledger row (GET /api/usage/recent, `SELECT *` on
 * ai_usage_log) carries `timestamp`; this page read `created_at`, which that
 * table does not have, so every row showed "—".
 */
function callTime(r: UsageRecord): string | number | undefined {
    return r.timestamp ?? r.created_at;
}

/** The call's agent type: the ledger's `agent_type` (`type` from older answers). */
function callType(r: UsageRecord): string | undefined {
    return r.agent_type ?? r.type;
}

const PAGE_SIZE = 25;

interface ActivityPageProps {
    recent: UsageRecord[];
}

function DetailItem({ label, value }: { label: string; value: string }) {
    return (
        <div className="min-w-0">
            <div className={cx('mb-0.5 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{label}</div>
            <div className={cx('break-all font-medium tabular-nums text-[var(--ui-text)]', TEXT_MD)}>{value}</div>
        </div>
    );
}

/** One call opened: tokens and cost split by input/output, and where it came from. */
function CallDetail({ r }: { r: UsageRecord }) {
    const { t } = useTranslation();
    return (
        <div role="row" className="grid grid-cols-2 gap-4 border-b border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-3 pl-8 pr-4 sm:grid-cols-3">
            <DetailItem label={t('admin_monitoring.activity_detail_prompt_tokens', 'Prompt tokens')} value={fmt(r.prompt_tokens)} />
            <DetailItem label={t('admin_monitoring.activity_detail_completion_tokens', 'Completion tokens')} value={fmt(r.completion_tokens)} />
            <DetailItem label={t('admin_monitoring.activity_detail_total_tokens', 'Total tokens')} value={fmt(r.total_tokens)} />
            <DetailItem label={t('admin_monitoring.activity_detail_input_cost', 'Input cost')} value={fmtCost(r.input_cost || 0)} />
            <DetailItem label={t('admin_monitoring.activity_detail_output_cost', 'Output cost')} value={fmtCost(r.output_cost || 0)} />
            <DetailItem label={t('admin_monitoring.activity_detail_total_cost', 'Total cost')} value={fmtCost(r.estimated_cost || 0)} />
            <DetailItem label={t('admin_monitoring.activity_detail_source', 'Source')} value={sourceName(r.source, t)} />
            <DetailItem label={t('admin_monitoring.col_model', 'Model')} value={r.model || 'Unknown'} />
            {r.conversation_id && <DetailItem label={t('admin_monitoring.activity_detail_conversation', 'Conversation')} value={r.conversation_id.slice(0, 12) + '…'} />}
            {r.user_id && <DetailItem label={t('admin_monitoring.activity_detail_user', 'User')} value={r.display_name || r.user_id} />}
        </div>
    );
}

function activityColumns(t: TranslateFn): TableColumn[] {
    return [
        { id: 'time', label: t('admin_monitoring.col_time', 'Time'), width: '90px' },
        { id: 'source', label: t('admin_monitoring.col_source_agent', 'Source / agent'), width: 'minmax(0,1fr)' },
        { id: 'model', label: t('admin_monitoring.col_model', 'Model'), width: 'minmax(0,1fr)', foldBelow: 900 },
        { id: 'tokens', label: t('admin_monitoring.col_tokens', 'Tokens'), width: '70px', align: 'right' },
        { id: 'latency', label: t('admin_monitoring.col_latency', 'Latency'), width: '70px', align: 'right' },
        { id: 'cost', label: t('admin_monitoring.col_cost', 'Cost'), width: '84px', align: 'right' },
        { id: 'type', label: t('admin_monitoring.col_type', 'Type'), width: '76px', align: 'right', foldBelow: 900 },
        { id: 'open', label: '', width: '20px' },
    ];
}

function CallRow({ r, columns, open, onToggle }: { r: UsageRecord; columns: TableColumn[]; open: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    const lf = useLocaleFormat();
    const src = getSourceDetails(r.source, t);
    const SourceIcon = src.icon;
    const at = callTime(r);
    const type = callType(r);
    return (
        <TableRow columns={columns} expanded={open} ariaExpanded={open} onClick={onToggle}>
            <TableCell column={columns[0]} className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                {at && lf.relative(at) ? <time title={lf.dateTime(at)}>{lf.relative(at)}</time> : '—'}
            </TableCell>
            <TableCell column={columns[1]}>
                <span className="flex min-w-0 items-center gap-1.5">
                    <SourceIcon className="size-4 shrink-0 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate font-medium text-[var(--ui-text)]">{callName(r, t)}</span>
                </span>
                <span className={cx(TABLE_FOLDED_ONLY[900], 'truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{shortModel(r.model)}{type ? ` · ${agentTypeName(type, t)}` : ''}</span>
            </TableCell>
            <TableCell column={columns[2]} className={cx('truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{shortModel(r.model)}</TableCell>
            <TableCell column={columns[3]} className="font-medium tabular-nums text-[var(--ui-text)]">{fmt(r.total_tokens)}</TableCell>
            <TableCell column={columns[4]} className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_SM)}>{fmtDuration(r.duration_ms)}</TableCell>
            <TableCell column={columns[5]} className="tabular-nums text-[var(--ui-text-muted)]">{fmtCost(r.estimated_cost || 0)}</TableCell>
            <TableCell column={columns[6]}>{type ? <span className={CHIP}>{agentTypeName(type, t)}</span> : <span className="text-[var(--ui-text-subtle)]">—</span>}</TableCell>
            <TableCell column={columns[7]}>
                <ChevronRight className={cx('size-4 text-[var(--ui-text-subtle)] transition-transform', open && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
            </TableCell>
        </TableRow>
    );
}

function sortedSet(values: (string | undefined)[]) {
    return Array.from(new Set(values.filter(Boolean) as string[])).sort();
}

export function ActivityPage({ recent }: ActivityPageProps) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [filterSource, setFilterSource] = useState('');
    const [filterModel, setFilterModel] = useState('');
    const [offset, setOffset] = useState(0);
    const [expanded, setExpanded] = useState<string | number | null>(null);

    const filtered = useMemo(() => {
        const q = search.toLowerCase();
        return recent
            .filter(r => !filterSource || r.source === filterSource)
            .filter(r => !filterModel || r.model === filterModel)
            .filter(r => !q || [r.source, r.model, r.agent_name, callType(r), callName(r, t), sourceName(r.source, t)].some(v => v?.toLowerCase().includes(q)));
    }, [recent, filterSource, filterModel, search, t]);

    const paged = filtered.slice(offset, offset + PAGE_SIZE);
    const sourceOptions = useMemo(() => sortedSet(recent.map(r => r.source)), [recent]);
    const modelOptions = useMemo(() => sortedSet(recent.map(r => r.model)), [recent]);
    const columns = activityColumns(t);
    const resetting = <T,>(set: (v: T) => void) => (v: T) => { set(v); setOffset(0); };

    return (
        <div className="flex flex-col gap-3">
            <FilterRow count={filtered.length === 1 ? t('admin_monitoring.activity_count_one', '{n} call', { n: filtered.length }) : t('admin_monitoring.activity_count_other', '{n} calls', { n: filtered.length })}>
                <SearchField value={search} onChange={resetting(setSearch)} placeholder={t('admin_monitoring.activity_search', 'Search calls...')} className="w-full sm:w-56" />
                <SelectField icon={Activity} value={filterSource} onChange={resetting(setFilterSource)} label={t('admin_monitoring.all_sources', 'All sources')}>
                    <option value="">{t('admin_monitoring.all_sources', 'All sources')}</option>
                    {sourceOptions.map(s => <option key={s} value={s}>{sourceName(s, t)}</option>)}
                </SelectField>
                <SelectField icon={Cpu} value={filterModel} onChange={resetting(setFilterModel)} label={t('admin_monitoring.all_models', 'All models')}>
                    <option value="">{t('admin_monitoring.all_models', 'All models')}</option>
                    {modelOptions.map(m => <option key={m} value={m}>{shortModel(m)}</option>)}
                </SelectField>
            </FilterRow>
            <DataTable<UsageRecord & { id?: string }>
                ariaLabel={t('admin.mon_activity')}
                columns={columns}
                rows={paged as (UsageRecord & { id?: string })[]}
                rowKey={(r, i) => r.id || i}
                empty={<Empty text={t('admin_monitoring.activity_empty', 'No API calls found')} />}
                footer={filtered.length > PAGE_SIZE ? <Pager offset={offset} limit={PAGE_SIZE} total={filtered.length} onOffset={setOffset} /> : null}
                renderRow={(r, ctx) => {
                    const key = r.id || ctx.index;
                    const open = expanded === key;
                    return (
                        <>
                            <CallRow r={r} columns={columns} open={open} onToggle={() => setExpanded(open ? null : key)} />
                            {open && <CallDetail r={r} />}
                        </>
                    );
                }}
            />
        </div>
    );
}
