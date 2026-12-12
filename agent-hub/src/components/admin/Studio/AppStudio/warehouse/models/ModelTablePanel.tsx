/**
 * The screen of a model table, across the Data area (not a panel over it, so the assistant beside the
 * editor stays usable): a header with the way back, the table's name, how fresh it is and Refresh;
 * held rows when a check holds new ones (a line to Activity, where they are decided, when the screen
 * can open it); then the query editor as one wide screen, the rows after the
 * chosen step across the page and the steps and checks in the panel on the right. Next to Steps that
 * panel holds who reads the table (a door to the access grid of the Roles area when the screen can
 * open it, else the form of ModelAccessForm.tsx), its refreshes from the run log, and the extra panels registered in
 * tableSidePanels.ts.
 */
import { CircleAlert, RefreshCw, Workflow } from 'lucide-react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { StatusPill } from '@/ui/StatusPill';
import type { WarehouseApi } from '@/api/studioWarehouse';
import type { ModelTablesApi, ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import HeldRows from '../map/HeldRows';
import QueryEditor from '../query/QueryEditor';
import { isLive } from '../warehouseQueries';
import { durationText, refusalText, runOutcomeText, runPill } from '../sourcesModel';
import { refreshedText, useNow } from './freshnessWords';
import ModelAccessForm from './ModelAccessForm';
import { useModelChange, useModelRuns } from './modelTableQueries';
import PeriodRebuild from './PeriodRebuild';
import { refreshModeText } from './refreshModeWords';
import TableShape from './TableShape';
import { TABLE_SIDE_PANELS } from './tableSidePanels';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

export interface ModelTablePanelProps {
    api: ModelTablesApi;
    runsApi: WarehouseApi;
    appId: string;
    view: ModelTablesView;
    table: ModelTableView;
    disabled?: boolean;
    /** Back to the list of tables; a draft of the steps is kept (recipeDraft.ts). */
    onClose: () => void;
    /** Whether the steps hold a draft that is not published yet. */
    onChangedChange?: (changed: boolean) => void;
    /** Opens Activity on this table: held rows are decided there (without it, here). */
    onOpenActivity?: (tableId: string) => void;
    /** Open "Make this a model" at once. */
    startMaking?: boolean;
    /** Opens Access and privacy in the Roles area, where who reads the table is set (without it, here). */
    onOpenAccess?: () => void;
}

type ModelHeaderProps = Pick<ModelTablePanelProps, 'onClose' | 'table' | 'disabled'> & { busy: boolean; onRefresh: () => void };

function ModelHeader({ table, onClose, disabled, busy, onRefresh }: ModelHeaderProps) {
    const { t, resolvedLocale } = useTranslation();
    const fresh = refreshedText(table, useNow(), resolvedLocale, t);
    return (
        <div className="studio-model-heading">
            <Button size="sm" variant="ghost" onClick={onClose}>{t('studio_table.screen.back', '‹ Model tables')}</Button>
            <span className="studio-data-glyph" data-layer="model"><Workflow size={19} aria-hidden /></span>
            <div className="mr-auto flex min-w-0 flex-col gap-1">
                <h2 className="wrap-anywhere text-lg font-semibold">{table.name}</h2>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--ui-text-muted)]">
                    {table.rows !== null ? <span>{t('studio_workspace.servedRows', 'In the app · {n} rows', { n: table.rows.toLocaleString(resolvedLocale) })}</span> : null}
                    {fresh ? <span data-testid="table-freshness">{fresh}</span> : null}
                </div>
            </div>
            {table.lastRun ? <StatusPill {...modelRunPill(table.lastRun, t, table.held ? 'waiting' : 'turned_down')} /> : null}
            <Button size="sm" icon={RefreshCw} disabled={disabled || table.held || isLive(table.lastRun)} busy={busy} onClick={onRefresh}>
                {t('studio_warehouse.models.refresh', 'Refresh')}
            </Button>
        </div>
    );
}

export default function ModelTablePanel({ api, runsApi, appId, view, table, disabled = false, onClose, onChangedChange, onOpenActivity, startMaking = false, onOpenAccess }: ModelTablePanelProps) {
    const { t } = useTranslation();
    const refresh = useModelChange(appId, () => api.refresh(appId, table.id));
    const onRefresh = () => refresh.mutate(undefined, {
        onSuccess: (r) => { toast.success(r.existing ? t('studio_warehouse.models.refresh_already', 'This model table is already refreshing, or waiting to.') : t('studio_warehouse.models.refresh_queued', 'The model table is refreshed in a moment.')); },
        onError: (e) => toast.error(refusalText(e, t)),
    });
    const sidePanels = [
        { id: 'access', label: t('studio_warehouse.mpanel.tab.access', 'Access'), content: onOpenAccess ? <AccessDoor onOpen={onOpenAccess} t={t} /> : <ModelAccessForm api={api} appId={appId} view={view} table={table} disabled={disabled} /> },
        { id: 'runs', label: t('studio_warehouse.mpanel.tab.runs', 'Refreshes'), content: <RunsTab api={runsApi} appId={appId} table={table} disabled={disabled} t={t} /> },
        ...TABLE_SIDE_PANELS.map((p) => ({ id: p.id, label: p.label(t), content: p.render({ api, appId, view, table, disabled }) })),
    ];
    return (
        <section className="studio-model-screen flex min-w-0 flex-col gap-3 p-4" data-testid="model-panel" aria-label={table.name}>
            <ModelHeader table={table} onClose={onClose} onRefresh={onRefresh} disabled={disabled} busy={refresh.isPending} />
            {table.held && onOpenActivity ? (
                <div className="studio-preview-held flex flex-wrap items-center gap-2" role="status" data-testid="held-in-activity">
                    <CircleAlert size={16} aria-hidden />
                    <span>{t('studio_activity.held.in_activity', 'New rows are waiting for you.')}</span>
                    <Button size="sm" onClick={() => onOpenActivity(table.id)}>{t('studio_activity.held.open_activity', 'Open in Activity')}</Button>
                </div>
            ) : <HeldRows api={api} appId={appId} table={table} disabled={disabled} />}
            {table.lastRun?.errorCode === 'check_warned' ? <p className="studio-preview-held" role="status">{t('studio_workspace.usedWarning', 'New data is in use with a quality warning. Open Refreshes to review the last run.')}</p> : null}
            <TableShape appId={appId} table={table} disabled={disabled} startMaking={startMaking} />
            <QueryEditor api={api} appId={appId} view={view} table={table} disabled={disabled} onChangedChange={onChangedChange} sidePanels={sidePanels} />
        </section>
    );
}

/** Who reads a model table is set in one place, the access grid of the Roles area: the tab says so and opens it. */
function AccessDoor({ onOpen, t }: { onOpen: () => void; t: T }) {
    return (
        <div className="flex flex-col gap-2" data-testid="access-door">
            <p className={MUTED}>{t('studio_privacy.door.model_table', 'Who reads this table is set with the other tables of the app, in Roles → Access and privacy.')}</p>
            <div><Button size="sm" onClick={onOpen}>{t('studio_privacy.door.open', 'Access and privacy')}</Button></div>
        </div>
    );
}

function RunsTab({ api, appId, table, disabled, t }: { api: WarehouseApi; appId: string; table: ModelTableView; disabled: boolean; t: T }) {
    const { resolvedLocale } = useTranslation();
    const q = useModelRuns(api, appId, table.id);
    const runs = q.data ?? [];
    // Counts in the reader's language: "105.000 rijen", not "105000 rijen".
    const number = new Intl.NumberFormat(resolvedLocale);
    if (q.isPending) return <p className={MUTED}>{t('studio_warehouse.models.loading', 'Loading the model tables…')}</p>;
    if (q.error) return <p className={MUTED} role="alert">{t('studio_workspace.runsUnavailable', 'Load history is unavailable.')}</p>;
    if (!runs.length) return <p className={MUTED}>{t('studio_warehouse.mpanel.runs_none', 'This model table has not been refreshed yet.')}</p>;
    return (
        <>
        <ul className="studio-model-runs flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
            {runs.map((r, i) => (
                <li key={r.jobId} className="flex flex-wrap items-center gap-2 border-t pt-1 border-[var(--border-default)]" data-run-status={r.status}>
                    <StatusPill {...modelRunPill(r, t, heldFate(runs, i, table.held))} />
                    {r.status === 'done' ? <span>{t('studio_warehouse.models.rows', '{n} rows', { n: number.format(r.inserted) })}</span> : null}
                    <span>{durationText(r.durationMs)}</span>
                    <span>{r.startedAt ? new Date(r.startedAt).toLocaleString(resolvedLocale) : ''}</span>
                    {r.refreshMode ? <span className="w-full" data-testid="refresh-mode">{refreshModeText(r.refreshMode, t, resolvedLocale)}</span> : null}
                    <RefreshOutcome run={r} waiting={i === 0 && !!table.held} t={t} />
                </li>
            ))}
        </ul>
        <PeriodRebuild appId={appId} table={table} disabled={disabled} />
        </>
    );
}

function RefreshOutcome({ run, waiting, t }: { run: Parameters<typeof runPill>[0]; waiting: boolean; t: T }) {
    if (run.errorCode === 'check_held' && !waiting) return null;
    const message = runOutcomeText(run, t);
    return message ? <span className="w-full text-[var(--text-primary)]">{message}</span> : null;
}


/** What came of a held run: its rows wait now, were let through (a later run of the owner's approval), were turned down, or were simply replaced. */
export type HeldFate = 'waiting' | 'let_through' | 'turned_down' | 'held';

export function modelRunPill(run: Parameters<typeof runPill>[0], t: T, fate: HeldFate = 'waiting'): ReturnType<typeof runPill> {
    const pill = runPill(run, t);
    if (run.status === 'running') return { ...pill, label: t('studio_warehouse.models.status_running', 'Refreshing') };
    // Rows a check held: nothing broke; the badge says whether they still wait.
    if (run.status === 'failed' && run.errorCode === 'check_held') {
        if (fate === 'let_through') return { status: 'done', label: t('studio_warehouse.models.status_let_through', 'Let through') };
        if (fate === 'turned_down') return { status: 'draft', label: t('studio_warehouse.models.status_turned_down', 'Turned down') };
        if (fate === 'held') return { status: 'draft', label: t('studio_warehouse.models.status_held_past', 'Held') };
        return { status: 'waiting', label: t('studio_warehouse.models.status_held', 'Waits for you') };
    }
    return pill;
}

/** The fate of a held run, from the runs newest first (`index` is its place) and whether rows are held now. */
export function heldFate(runs: ReadonlyArray<{ trigger: string | null }>, index: number, heldNow: boolean | undefined): HeldFate {
    if (index === 0) return heldNow ? 'waiting' : 'turned_down';
    return runs[index - 1]?.trigger === 'approved' ? 'let_through' : 'held';
}
