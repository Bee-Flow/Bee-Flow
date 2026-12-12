/**
 * The model tables group of the Models subtab (Data view): the app's model tables with where they
 * come from, their rows, who reads them and their last refresh; "New model table" makes one from a
 * raw table as it is (a recipe with only `from`), and a table's name opens its screen across the
 * area (ModelTablePanel) in place of the list. Steps changed there are a draft that is kept when the
 * screen closes (recipeDraft.ts), and the list says "Draft" on that table. The owner's part of the
 * app: a builder reads that here. The api objects are injectable (tests).
 */
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Drawer } from '@/ui/Drawer';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { StatusPill } from '@/ui/StatusPill';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import { warehouseApi } from '@/api/studioWarehouse';
import type { WarehouseApi } from '@/api/studioWarehouse';
import { modelTablesApi } from '@/api/studioWarehouseModels';
import type { ModelTablesApi, ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import { useMayDo } from '../../collab/buildRights';
import OwnerPart from '../../collab/OwnerPart';
import { hasDraft } from '../query/recipeDraft';
import { refusalText } from '../sourcesModel';
import ModelTablePanel, { modelRunPill } from './ModelTablePanel';
import { accessText } from './modelTablesModel';
import { useModelChange, useModelTables } from './modelTableQueries';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface ModelTablesSectionProps {
    appId: string | undefined;
    disabled?: boolean;
    api?: ModelTablesApi;
    runsApi?: WarehouseApi;
    /** Told when a table's screen opens or closes (the area hides what is around the list meanwhile). */
    onScreenChange?: (open: boolean) => void;
}

export default function ModelTablesSection({ appId, disabled = false, api = modelTablesApi, runsApi = warehouseApi, onScreenChange }: ModelTablesSectionProps) {
    const { t } = useTranslation();
    // Model tables read loaded raw data, which is the owner's (collab/buildRights.ts `sources`).
    const mayOwn = useMayDo('sources');
    const q = useModelTables(api, mayOwn ? appId : undefined);
    const title = <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_warehouse.models.title', 'Model tables')}</h3>;
    if (!mayOwn) return <section className="flex flex-col gap-2 p-4">{title}<OwnerPart text={t('studio_warehouse.owner_only', 'The owner of the app adds, changes and loads its sources, with their own connections.')} /></section>;
    if (q.isPending && q.fetchStatus !== 'idle') return <section className="flex flex-col gap-2 p-4">{title}<p className={MUTED}>{t('studio_warehouse.models.loading', 'Loading the model tables…')}</p></section>;
    if (q.error) return <section className="flex flex-col gap-2 p-4">{title}<p className="text-xs text-[var(--text-secondary)]" role="alert">{t('studio_warehouse.models.load_failed', 'The model tables could not be shown: {message}', { message: errorMessage(q.error) || '' })}</p></section>;
    if (!q.data || !appId) return null;
    return <ModelTables view={q.data} api={api} runsApi={runsApi} appId={appId} disabled={disabled} title={title} onScreenChange={onScreenChange} t={t} />;
}

interface ListProps { view: ModelTablesView; api: ModelTablesApi; runsApi: WarehouseApi; appId: string; disabled: boolean; title: ReactNode; onScreenChange?: (open: boolean) => void; t: T }

function ModelTables({ view, api, runsApi, appId, disabled, title, onScreenChange, t }: ListProps) {
    const [open, setOpen] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const table = view.tables.find((x) => x.id === open) ?? null;
    useEffect(() => { onScreenChange?.(!!table); }, [onScreenChange, table]);
    // A table's screen takes the place of the list; its draft stays when it closes.
    if (table) return <ModelTablePanel key={table.id} api={api} runsApi={runsApi} appId={appId} view={view} table={table} disabled={disabled} onClose={() => setOpen(null)} />;
    return (
        <section className="flex flex-col gap-3 p-4" data-testid="model-tables" aria-label={t('studio_warehouse.models.list_aria', 'Model tables')}>
            <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                    {title}
                    <p className={MUTED}>{t('studio_table.words.models_intro', 'A model table shows loaded data in a form screens can use. It is built again from the loaded data at every refresh, and until you give roles access only you see its rows.')}</p>
                </div>
                <Button size="sm" variant="primary" disabled={disabled || !view.rawTables.length} onClick={() => setAdding(true)}>{t('studio_warehouse.models.add', 'New model table')}</Button>
            </div>
            {!view.rawTables.length ? <p className={MUTED}>{t('studio_table.words.no_loaded', 'Load a source first: a model table is made from the data it loads.')}</p> : null}
            {view.tables.length ? (
                <ul className="flex flex-col gap-1">
                    {view.tables.map((x) => <ModelRow key={x.id} table={x} view={view} api={api} appId={appId} disabled={disabled} onOpen={() => setOpen(x.id)} t={t} />)}
                </ul>
            ) : <p className={MUTED}>{t('studio_warehouse.models.none', 'This app has no model tables yet.')}</p>}
            {adding ? <CreateModelTable api={api} appId={appId} view={view} onClose={() => setAdding(false)} onMade={(id) => { setAdding(false); setOpen(id); }} t={t} /> : null}
        </section>
    );
}

/** How fresh a table is against its own freshness setting; nothing without one. */
function freshnessText(freshness: ModelTableView['freshness'], t: T): string | null {
    if (freshness === 'fresh') return t('studio_warehouse.models.fresh', 'Up to date');
    if (freshness === 'behind') return t('studio_warehouse.models.behind', 'Behind');
    if (freshness === 'late') return t('studio_warehouse.models.late', 'Late');
    return null;
}

function ModelRow({ table: x, view, api, appId, disabled, onOpen, t }: { table: ModelTableView; view: ModelTablesView; api: ModelTablesApi; appId: string; disabled: boolean; onOpen: () => void; t: T }) {
    const refresh = useModelChange(appId, () => api.refresh(appId, x.id));
    const rows = x.rows === null ? t('studio_warehouse.models.not_filled', 'Not filled yet') : t('studio_warehouse.models.rows', '{n} rows', { n: x.rows });
    const meta = [
        x.from ? t('studio_warehouse.models.from', 'From {name}', { name: x.from.name }) : null, rows,
        x.storage ? t('studio_warehouse.models.per_month', 'Stored per month, {n} parts', { n: x.storage.parts }) : null,
        x.refresh === 'after_upstream' ? t('studio_warehouse.models.after_load', 'Refreshed after each load') : t('studio_warehouse.models.by_hand', 'Refreshed by hand'),
        accessText(x, view.roles, t),
        freshnessText(x.freshness, t),
        hasDraft(appId, x.id) ? t('studio_table.draft.on_card', 'Draft') : null,
    ].filter(Boolean).join(' · ');
    return (
        <li className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 border-[var(--border-default)]" data-model-table={x.key}>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
                <span className="block truncate text-sm font-medium text-[var(--text-primary)]">{x.name}</span>
                <span className={MUTED}>{meta}</span>
            </button>
            {x.lastRun ? <StatusPill {...modelRunPill(x.lastRun, t, x.held ? 'waiting' : 'turned_down')} /> : null}
            <Button size="sm" disabled={disabled} busy={refresh.isPending} onClick={() => refresh.mutate(undefined, {
                onSuccess: (r) => toast.success(r.existing ? t('studio_warehouse.models.refresh_already', 'This model table is already refreshing, or waiting to.') : t('studio_warehouse.models.refresh_queued', 'The model table is refreshed in a moment.')),
                onError: (e) => toast.error(refusalText(e, t)),
            })}>{t('studio_warehouse.models.refresh', 'Refresh')}</Button>
        </li>
    );
}

/** "New model table": from which loaded data (`initialFrom` first when given) and its name, in a drawer on the right. */
export function CreateModelTable({ api, appId, view, onClose, onMade, t, initialFrom }: { api: ModelTablesApi; appId: string; view: ModelTablesView; onClose: () => void; onMade: (id: string) => void; t: T; initialFrom?: string | null }) {
    const id = useId();
    const [from, setFrom] = useState(view.rawTables.find((r) => r.id === initialFrom)?.id ?? view.rawTables[0]?.id ?? '');
    const [name, setName] = useState('');
    const make = useModelChange(appId, () => api.create(appId, from, name.trim() || undefined));
    const submit = () => make.mutate(undefined, {
        onSuccess: (r) => { toast.success(t('studio_warehouse.create.done', 'The model table is made; it fills in a moment.')); onMade(r.tableId); },
        onError: (e) => toast.error(refusalText(e, t)),
    });
    return (
        <Drawer open onClose={onClose} title={t('studio_warehouse.create.title', 'New model table')}>
            <form className="flex flex-col gap-2 p-4" onSubmit={(e) => { e.preventDefault(); submit(); }} data-testid="model-create">
                <label htmlFor={`${id}-from`} className={MUTED}>{t('studio_table.words.loaded_data', 'Loaded data')}</label>
                <Select id={`${id}-from`} value={from} onChange={(e) => setFrom(e.target.value)}>
                    {view.rawTables.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
                <label htmlFor={`${id}-name`} className={MUTED}>{t('studio_warehouse.create.name', 'Name')}</label>
                <TextField id={`${id}-name`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                <p className={MUTED}>{t('studio_table.words.create_note', 'The model table starts as the loaded data as it is: every column, every row. You can add steps afterwards, and it is refreshed after each load.')}</p>
                <div className="flex gap-2">
                    <Button size="sm" variant="primary" type="submit" disabled={!from} busy={make.isPending}>{t('studio_warehouse.create.submit', 'Make model table')}</Button>
                    <Button size="sm" variant="ghost" onClick={onClose}>{t('studio_warehouse.create.cancel', 'Cancel')}</Button>
                </div>
            </form>
        </Drawer>
    );
}
