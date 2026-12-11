/**
 * In the connector form, for a connector that loads into the app's data (a source: it has a load
 * block): what it loads, where to, how often, its state and its last load, and a link that opens
 * it on the Sources tab. Such a connector is filled by its loads, so the form does not offer to
 * keep it in a table (a connector has a load or a sync, never both: dataModel/warehouseValidate.mts).
 * What, where and how often come from the connector itself, so an unsaved change shows at once;
 * the state and the last load come from the Sources tab's overview. Opening the Sources tab closes
 * the table designer, so with changes that are not saved it asks first.
 */
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { StatusPill } from '@/ui/StatusPill';
import { warehouseApi } from '@/api/studioWarehouse';
import type { DataRun, WarehouseApi } from '@/api/studioWarehouse';
import { focusSource } from './sourceFocus';
import { runOutcomeText, runPill, scheduleText, sourceStateText, strategyText } from './sourcesModel';
import { useWarehouse } from './warehouseQueries';

type T = ReturnType<typeof useTranslation>['t'];
type Obj = Record<string, unknown>;

export interface ConnectorLoadProps {
    connector: { id: string; load?: unknown };
    tables: ReadonlyArray<{ id: string; key?: string; name?: string }>;
    appId: string | null;
    /** Opens the Sources tab (the table designer's link there); the source is selected and opened. */
    onOpenSources?: (() => void) | null;
    /** False while the data model has changes that are not saved: opening the Sources tab would drop them. */
    saved?: boolean;
    api?: WarehouseApi;
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const MUTED = 'text-xs text-[var(--text-tertiary)]';

/** Whether a connector loads into the app's data: it has a load block. */
export function loadsIntoApp(connector: { id: string; load?: unknown }): boolean {
    return isObject(connector.load);
}

/** What the load block says: where to, what each load does, how often. */
function loadSummary(load: unknown, tables: ConnectorLoadProps['tables'], t: T): string {
    const l = isObject(load) ? load : {};
    const target = typeof l.target === 'string' ? l.target : '';
    const table = tables.find((x) => x.id === target);
    const every = isObject(l.schedule) ? Number(l.schedule.everyMinutes) : NaN;
    return t('studio_warehouse.load.summary', 'Loads into "{table}" · {strategy} · {schedule}', {
        table: table?.name || table?.key || target,
        strategy: strategyText(typeof l.strategy === 'string' ? l.strategy : 'full', t),
        schedule: scheduleText({ everyMinutes: Number.isFinite(every) && every > 0 ? every : null }, t),
    });
}

export default function ConnectorLoad({ connector, tables, appId, onOpenSources = null, saved = true, api = warehouseApi }: ConnectorLoadProps) {
    const { t } = useTranslation();
    const [asking, setAsking] = useState(false);
    const q = useWarehouse(api, appId ?? undefined);
    const summary = loadSummary(connector.load, tables, t);
    const source = q.data?.sources.find((s) => s.id === connector.id) ?? null;
    const title = t('studio_warehouse.load.title', "This connector loads into your app's data");
    const open = () => { focusSource(connector.id); onOpenSources?.(); };
    return (
        <section aria-label={title} data-testid="connector-load" className="flex flex-col gap-2 rounded-lg border px-3 py-2 border-[var(--border-default)]">
            <h4 className="text-sm font-medium text-[var(--text-primary)]">{title}</h4>
            <p className="text-xs text-[var(--text-secondary)]">{summary}</p>
            {source ? <p className={MUTED}>{sourceStateText(source, t)}</p> : null}
            {source ? <LastLoad run={source.lastRun} t={t} /> : null}
            {q.data && !source ? <p className={MUTED}>{t('studio_warehouse.load.not_saved', 'Save the data model to see this source on the Sources tab.')}</p> : null}
            {onOpenSources ? (
                <div>
                    <Button size="sm" onClick={() => { if (saved) open(); else setAsking(true); }}>{t('studio_warehouse.load.open', 'Open in Sources')}</Button>
                    <ConfirmDialog open={asking} destructive onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); open(); }}
                        title={t('studio_warehouse.load.unsaved_title', 'Open Sources without saving?')}
                        description={t('studio_warehouse.load.unsaved_note', 'The data model has changes that are not saved. Opening Sources closes the table designer, and those changes are lost.')}
                        confirmLabel={t('studio_warehouse.load.open_unsaved', 'Open without saving')} cancelLabel={t('studio_warehouse.panel.cancel', 'Cancel')} />
                </div>
            ) : null}
        </section>
    );
}

function LastLoad({ run, t }: { run: DataRun | null; t: T }) {
    if (!run) return <p className={MUTED}>{t('studio_warehouse.load.never', 'It has not loaded yet.')}</p>;
    const at = run.endedAt || run.startedAt || run.queuedAt;
    const outcome = runOutcomeText(run, t);
    return (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <StatusPill {...runPill(run, t)} />
            {at ? <span>{t('studio_warehouse.load.last_run', 'Last load: {when}', { when: new Date(at).toLocaleString() })}</span> : null}
            {outcome ? <span>{outcome}</span> : null}
        </div>
    );
}
