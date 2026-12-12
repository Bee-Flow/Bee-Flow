import { useState } from 'react';
import { Cable, Clock3, Database, FileSearch, History, Search, Workflow } from 'lucide-react';
import type { SourceView, WarehouseApi, WarehouseView } from '@/api/studioWarehouse';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn as T } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { StatusPill } from '@/ui/StatusPill';
import { FieldIcon } from '../tables/FieldIcon';
import { fieldTypeWord } from '../tables/fieldTypeWords';
import { sourceChoices } from './ConnectionLibrary';
import SourceRuns from './SourceRuns';
import { freshnessOfSource, hasRunWarning, kindText, originRows, refusalText, runPill, scheduleText, sourceActions, sourceStateText, strategyText } from './sourcesModel';
import { isLive, useWarehouseChange } from './warehouseQueries';
import './sourceCatalogue.css';

type RawTable = WarehouseView['tables'][number];
type Filter = 'all' | 'review' | 'paused';
interface Catalogue {
    view: WarehouseView;
    api: WarehouseApi;
    appId: string | undefined;
    disabled: boolean;
    selectedId: string | null;
    onSelect: (id: string) => void;
    onTransform?: (rawId: string) => void;
    t: T;
}

function needsReview(source: SourceView) {
    const run = source.lastRun;
    return source.block === 'unconfirmed' || source.freshness?.state === 'late' || run?.status === 'failed' || hasRunWarning(run);
}

/** Find sources by the words shown in the overview and in the owner's connection details. */
function matches(s: SourceView, table: RawTable | undefined, t: T, needle: string) {
    if (!needle) return true;
    return [s.name, kindText(s.kind, t), table?.name, table?.key, ...originRows(s.origin, t).map(([, value]) => value)]
        .some((value) => value?.toLocaleLowerCase().includes(needle));
}

function useCatalogue({ view, t, selectedId }: Catalogue) {
    const [filter, setFilter] = useState<Filter>('all');
    const [query, setQuery] = useState('');
    const sources = view.sources;
    const groups = {
        all: { name: t('studio_workspace.sourcesAll', 'All'), rows: sources },
        review: { name: t('studio_workspace.sourcesReview', 'Needs attention'), rows: sources.filter(needsReview) },
        paused: { name: t('studio_workspace.sourcesPaused', 'Paused'), rows: sources.filter((s) => s.block === 'paused') },
    };
    const tables = new Map(view.tables.map((x) => [x.id, x]));
    const needle = query.trim().toLocaleLowerCase();
    const visible = groups[filter].rows.filter((s) => matches(s, tables.get(s.target), t, needle));
    const current = visible.find((s) => s.id === selectedId) ?? visible[0];
    const label = t('studio_workspace.sourceSearch', 'Find a source, file or table');
    const controls = (
        <div className="studio-view-controls" role="group" aria-label={t('studio_workspace.sourceFilters', 'Filter sources')}>
            <label className="studio-search">
                <Search size={16} aria-hidden />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={label} placeholder={label} />
            </label>
            {(Object.keys(groups) as Filter[]).map((id) => (
                <button type="button" className="studio-source-filter" key={id} onClick={() => setFilter(id)} aria-pressed={id === filter} data-filter={id}>
                    {groups[id].name} <span>{groups[id].rows.length}</span>
                </button>
            ))}
        </div>
    );
    const connected = new Set(sources.map((source) => source.target));
    const detached = filter === 'all' ? view.tables.filter((table) => !connected.has(table.id)
        && [table.key, table.name].some((text) => text.toLocaleLowerCase().includes(needle))) : [];
    return { controls, visible, current, detached, tables, clear: () => { setFilter('all'); setQuery(''); } };
}

function LoadedTable({ table, t }: { table: RawTable; t: T }) {
    const [expanded, setExpanded] = useState(false);
    const fields = table.fields || [];
    const shown = expanded ? fields : fields.slice(0, 8);
    return (
        <section className="studio-loaded-table" aria-label={t('studio_warehouse.tables.title', 'Raw data')}>
            <h4>
                <Database size={16} aria-hidden />
                {table.name}{table.rows != null ? ` · ${t('studio_warehouse.tables.rows', '{n} rows', { n: table.rows })}` : ''}
                {!!fields.length && <span>{t('studio_workspace.columns', '{n} columns', { n: fields.length })}</span>}
            </h4>
            {!!fields.length && <ul>
                {shown.map((column) => <li key={column.key}>
                    <FieldIcon type={column.type} />
                    <span title={column.key}>{column.name || column.key}</span>
                    <span>{fieldTypeWord(t, column.type)}</span>
                </li>)}
                {fields.length > 8 && <li><Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                    {expanded ? t('studio_workspace.showLess', 'Show less') : t('studio_workspace.moreFields', 'Show {n} more', { n: fields.length - 8 })}
                </Button></li>}
            </ul>}
        </section>
    );
}

export default function SourceCatalogue(props: Catalogue) {
    const { api, appId, t, view } = props;
    const { controls, visible, current, clear, detached, tables } = useCatalogue(props);
    const selectedTable = current ? tables.get(current.target) : undefined;
    return <>
        {!view.sources.length ? <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_warehouse.none', 'This app has no sources yet.')}</p> : <div className="studio-source-catalogue">
            {controls}
            {current ? <SourceList {...props} tables={tables} visible={visible} selectedId={current.id} /> : (
                <div className="flex flex-wrap items-center justify-center gap-3 p-6 text-sm">
                    <FileSearch size={18} aria-hidden />
                    {t('studio_workspace.noSources', 'No sources match these filters.')}
                    <Button size="sm" onClick={clear}>{t('studio_workspace.resetFilters', 'Clear filters')}</Button>
                </div>
            )}
        </div>}
        {current ? <div className="studio-source-history">
            <History className="float-left mr-2 mt-0.5 text-[var(--studio-blue)]" size={16} aria-hidden />
            <SourceRuns api={api} appId={appId} source={current} />
            {selectedTable && <LoadedTable key={selectedTable.id} table={selectedTable} t={t} />}
        </div> : null}
        {!!detached.length && <div className="studio-source-history">
            <h3>{t('studio_workspace.detachedTables', 'Tables without a source')}</h3>
            {detached.map((table) => <LoadedTable key={table.id} table={table} t={t} />)}
        </div>}
    </>;
}

interface ListProps extends Catalogue { visible: SourceView[]; tables: Map<string, RawTable> }

/** One row per source: its name, table, strategy and schedule, its state, and what the owner can do now. */
function SourceList({ tables, visible, api, appId, disabled, selectedId, onSelect, t, onTransform }: ListProps) {
    const confirm = useWarehouseChange(appId, (ids: string[] | undefined) => api.confirm(appId as string, ids));
    const pause = useWarehouseChange(appId, ({ id, paused }: { id: string; paused: boolean }) => api.pause(appId as string, id, paused));
    const run = useWarehouseChange(appId, (id: string) => api.runNow(appId as string, id));
    const failed = (e: unknown) => toast.error(refusalText(e, t));
    const busy = disabled || confirm.isPending || pause.isPending || run.isPending;
    const resumed = () => toast.success(t('studio_warehouse.action.resumed', 'The source loads again.'));
    return (
        <ul className="studio-source-list" aria-label={t('studio_warehouse.sources.aria', 'Sources')}>
            {visible.map((s) => (
                <SourceRow key={s.id} onTransform={onTransform} source={s} table={tables.get(s.target)} selected={s.id === selectedId} busy={busy} t={t}
                    onSelect={() => onSelect(s.id)}
                    onConfirm={() => confirm.mutate([s.id], { onError: failed, onSuccess: () => toast.success(t('studio_warehouse.action.confirmed', 'The source is confirmed: it loads as you from now on.')) })}
                    onPause={() => pause.mutate({ id: s.id, paused: true }, { onError: failed })}
                    onResume={() => pause.mutate({ id: s.id, paused: false }, { onSuccess: resumed, onError: failed })}
                    onRun={() => run.mutate(s.id, {
                        onSuccess: (r) => toast.success(r.existing ? t('studio_warehouse.action.already_queued', 'This source is already loading, or waiting to load.') : t('studio_warehouse.action.queued', 'The source will load in a moment.')),
                        onError: failed,
                    })} />
            ))}
            {visible.some((s) => !s.confirmed) ? <li className="p-3 text-xs text-[var(--ui-text-muted)]">{t('studio_warehouse.confirm_note', 'A source loads only after you confirm it. It then loads on your behalf, with your saved connection.')}</li> : null}
        </ul>
    );
}

interface RowProps extends Pick<Catalogue, 'onTransform'> { source: SourceView; table?: RawTable; selected: boolean; busy: boolean; t: T; onSelect: () => void; onConfirm: () => void; onPause: () => void; onResume: () => void; onRun: () => void }

function SourceRow({ source: s, table, selected, busy, t, onSelect, onConfirm, onPause, onResume, onRun, onTransform }: RowProps) {
    const can = sourceActions(s);
    return (
        <li className="studio-source-item" data-selected={selected}>
            <SourceDescription source={s} table={table} selected={selected} onSelect={onSelect} />
            <div className="studio-source-actions">
                {can.resume ? <StatusPill status="paused" /> : s.lastRun ? <StatusPill {...runPill(s.lastRun, t)} /> : null}
                {can.confirm ? <Button size="sm" variant="primary" disabled={busy} onClick={onConfirm}>{t('studio_warehouse.action.confirm', 'Confirm')}</Button> : null}
                {can.resume ? <Button size="sm" variant="primary" disabled={busy} onClick={onResume}>{t('studio_warehouse.action.resume', 'Resume')}</Button> : null}
                {can.run ? <Button size="sm" disabled={busy || isLive(s.lastRun)} onClick={onRun}>{t('studio_warehouse.action.run', 'Load now')}</Button> : null}
                {onTransform && s.lastRun?.status === 'done' ? <Button size="sm" icon={Workflow} disabled={busy} onClick={() => onTransform(s.target)}>{t('studio_workspace.transform', 'Transform')}</Button> : null}
                {can.pause ? <Button size="sm" variant="ghost" disabled={busy} onClick={onPause}>{t('studio_warehouse.action.pause', 'Pause')}</Button> : null}
            </div>
        </li>
    );
}

function SourceDescription({ source: s, table, selected, onSelect }: Pick<RowProps, 'source' | 'table' | 'selected' | 'onSelect'>) {
    const { t } = useTranslation();
    const choice = sourceChoices(t).find((c) => c.id === s.kind);
    const Icon = choice?.icon ?? Cable;
    const title = [choice?.title, ...originRows(s.origin, t).map(([, value]) => value)].filter(Boolean).join(' · ');
    const rows = table?.rows == null ? null : t('studio_warehouse.tables.rows', '{n} rows', { n: table.rows });
    const details = [table?.name || s.target, strategyText(s.strategy, t), scheduleText(s, t), sourceStateText(s, t)];
    const fresh = freshnessOfSource(s, t);
    return (
        <button type="button" className="studio-source-summary" onClick={onSelect} aria-pressed={selected}>
            <span className="studio-data-glyph" data-kind={s.kind}><Icon size={20} aria-hidden /></span>
            <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                    <strong className="wrap-anywhere text-sm font-semibold">{s.name}</strong>
                    <span className="min-w-0 wrap-anywhere" title={title}>{title}</span>
                </span>
                <span className="wrap-anywhere">{details.join(' · ')}</span>
            </span>
            <span className="studio-source-volume">
                {rows ? <strong>{rows}</strong> : null}
                {fresh ? <span data-state={s.freshness?.state}><Clock3 size={12} aria-hidden />{fresh}</span> : null}
            </span>
        </button>
    );
}
