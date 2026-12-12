/**
 * The Sources subtab of the Data view: the app's sources (connectors with a load block) with their
 * state and last load, Confirm, Load now, Pause and Resume, the loads of the selected source from
 * the run log (status, rows, duration, what happened as a sentence), and the raw data with its rows.
 * Every load is shown here, a failed one too (and one stopped at its page limit), without the AI
 * and without MCP. A link elsewhere can ask for one source to open (sourceFocus.ts).
 * When loading is off for the organisation it says why; every organisation sees the declaration,
 * which a zero-knowledge organisation's administrator accepts. "Add source" opens the wizard
 * (SourceWizard), a source's name opens its panel (SourcePanel). The api is injectable (tests).
 */
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Plus, Plug, ShieldCheck } from 'lucide-react';
import { ConnectorChoice, SourceChoices } from './ConnectionLibrary';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { errorMessage } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import { warehouseApi } from '@/api/studioWarehouse';
import type { WarehouseApi, WarehouseView } from '@/api/studioWarehouse';
import SourcePanel from './SourcePanel';
import SourceCatalogue from './SourceCatalogue';
import { takeSourceFocus } from './sourceFocus';
import type { SourceKind } from './sourceWizardModel';
import { refusalText } from './sourcesModel';
import { useRefreshWarehouse, useWarehouse, useWarehouseChange } from './warehouseQueries';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';

const SourceWizard = lazy(() => import('./SourceWizard'));

type T = ReturnType<typeof useTranslation>['t'];

interface Navigation {
    back?: ReactNode;
    onConnect?: () => void;
    onTransform?: (rawId: string) => void;
}

export interface SourcesTabProps extends Navigation {
    appId: string | undefined;
    /** While the AI builder streams: nothing is changed or run. */
    disabled?: boolean;
    api?: WarehouseApi;
    /** Open with the wizard for a new source, on this kind (a start on the Tables tab named it). */
    startAdding?: SourceKind | null;
}

const MUTED = 'text-xs text-[var(--text-tertiary)]';

export default function SourcesTab({ appId, disabled = false, api = warehouseApi, startAdding = null, ...navigation }: SourcesTabProps) {
    const { t } = useTranslation();
    // Taken when the tab opens, so a request is never left behind for a later visit, even when the tab cannot load.
    const [focus] = useState(takeSourceFocus);
    // Sources and their connections are the owner's (collab/buildRights.ts): a builder reads nothing here.
    const maySources = useMayDo('sources');
    const refresh = useRefreshWarehouse(appId);
    const q = useWarehouse(api, maySources ? appId : undefined);
    if (!maySources) {
        return (
            <div className="flex flex-col gap-2" data-testid="warehouse-sources-owner">
                <p className={MUTED}>{t('studio_warehouse.intro', 'Sources load rows from elsewhere into this app, as raw data. Every time a source loads is listed with its rows, how long it took and how it ended, also when it failed.')}</p>
                <OwnerPart text={t('studio_warehouse.owner_only', 'The owner of the app adds, changes and loads its sources, with their own connections.')} />
            </div>
        );
    }
    if (q.isPending && q.fetchStatus !== 'idle') return <p className={MUTED}>{t('studio_warehouse.loading', 'Loading the sources…')}</p>;
    if (q.error) return <p className="text-xs text-[var(--text-secondary)]" role="alert">{t('studio_warehouse.load_failed', 'The sources could not be shown: {message}', { message: errorMessage(q.error) || '' })}</p>;
    if (!q.data) return null;
    return <Sources {...navigation} view={q.data} api={api} appId={appId} disabled={disabled} focus={focus} startAdding={startAdding} refetch={refresh} t={t} />;
}

interface SourcesProps extends Navigation { view: WarehouseView; api: WarehouseApi; appId: string | undefined; disabled: boolean; focus: string | null; startAdding: SourceKind | null; refetch: () => void; t: T }

function showStorageNoticeFirst(view: WarehouseView) {
    return !view.available.ok || !view.engine.ok || !view.sources.length || (view.declaration.required && !view.declaration.accepted);
}

function Sources({ view, api, appId, disabled, focus, startAdding, refetch, t, back, onConnect, onTransform }: SourcesProps) {
    // A link that asked for one source (a connector that loads) opens with it selected and its panel open.
    const [selected, setSelected] = useState<string | null>(focus);
    const [panel, setPanel] = useState<string | null>(focus);
    const [adding, setAdding] = useState<SourceKind | null>(view.available.ok ? startAdding : null);
    const attention = showStorageNoticeFirst(view);
    const overlays = { view, api, appId, disabled, panel, adding: adding !== null, kind: adding, onTransform, setPanel, setAdding: () => setAdding(null), onSaved: (id: string) => { setAdding(null); setSelected(id); setPanel(id); refetch(); } };
    return (
        <div className="flex flex-col gap-4" data-testid="warehouse-sources">
            <div className="studio-command">
                <div className="mr-auto">
                    <h2>{t('studio_workspace.sources', 'Sources')}</h2>
                    <p>{t('studio_workspace.sources_note', 'Connect a source, confirm who loads it and check the first load before transforming the rows.')}</p>
                </div>
                {back}
                {onConnect && view.sources.length ? <Button icon={Plug} disabled={disabled} onClick={onConnect}>{t('studio_workspace.connector', 'App connector')}</Button> : null}
                {appId && view.available.ok ? <Button icon={Plus} variant="primary" disabled={disabled} onClick={() => setAdding('rest')}>{t('studio_warehouse.wizard.open', 'Add source')}</Button> : null}
            </div>
            {appId && view.available.ok && !view.sources.length ? (
                <SourceChoices onChoose={setAdding} disabled={disabled}>
                    {onConnect ? <ConnectorChoice onConnect={onConnect} disabled={disabled} /> : null}
                </SourceChoices>
            ) : null}
            {attention ? <Availability view={view} api={api} appId={appId} t={t} /> : null}
            <SourceCatalogue onTransform={onTransform} view={view} api={api} appId={appId} disabled={disabled} selectedId={selected} onSelect={(id) => { setSelected(id); setPanel(id); }} t={t} />
            <RawTables view={view} t={t} />
            {!attention ? <Availability view={view} api={api} appId={appId} t={t} /> : null}
            <Overlays {...overlays} />
        </div>
    );
}

interface OverlayProps extends Navigation {
    view: WarehouseView; api: WarehouseApi; appId: string | undefined; disabled: boolean; panel: string | null; adding: boolean; kind: SourceKind | null;
    setPanel: (id: string | null) => void; setAdding: (on: boolean) => void; onSaved: (id: string) => void;
}

/** The source panel and the wizard, on the right. */
function Overlays({ view, api, appId, disabled, panel, adding, kind, setPanel, setAdding, onSaved, onTransform }: OverlayProps) {
    if (!appId) return null;
    const open = view.sources.find((s) => s.id === panel) || null;
    const table = open ? view.tables.find((x) => x.id === open.target) : undefined;
    return (
        <>
            {open ? <SourcePanel key={open.id} onTransform={onTransform} api={api} appId={appId} source={open} tableName={table?.name || open.target} subjectFields={table?.subjectFields ?? []} fields={table?.fields ?? []} personalByName={table?.personalByName} disabled={disabled} onClose={() => setPanel(null)} /> : null}
            {adding ? (
                <Suspense fallback={null}>
                    <SourceWizard api={api} appId={appId} initialKind={kind ?? undefined} onClose={() => setAdding(false)} onSaved={onSaved} />
                </Suspense>
            ) : null}
        </>
    );
}

/**
 * Why loading is off, and the declaration: every organisation sees it. A zero-knowledge one has
 * loading off until an administrator accepts it; a managed one has loading on and reads it all
 * the same.
 */
function Availability({ view, api, appId, t }: { view: WarehouseView; api: WarehouseApi; appId: string | undefined; t: T }) {
    const code = view.available.code;
    return (
        <>
            {code ? <p className="text-sm text-[var(--text-secondary)]" role="status">{t(`studio_warehouse.unavailable.${code}`, view.available.message || code)}</p> : null}
            {!view.engine.ok ? <p className="text-sm text-[var(--text-secondary)]">{t('studio_warehouse.engine_pg', "Sources need the app's data on the new database. Move the app's data first; the table designer shows how.")}</p> : null}
            {view.orgId ? (
                <section className="studio-storage-notice" aria-label={t('studio_warehouse.declaration.title', 'Declaration')}>
                    <h3 className="mb-1 flex items-center gap-2 text-sm font-medium"><ShieldCheck size={16} aria-hidden />{t('studio_warehouse.declaration.title', 'Declaration')}</h3>
                    <p className="mb-2 text-xs text-[var(--text-secondary)]">{t('studio_warehouse.declaration.text', view.declaration.text)}</p>
                    <DeclarationState view={view} api={api} appId={appId} t={t} />
                </section>
            ) : null}
        </>
    );
}

/** Under the declaration: the accept button while a zero-knowledge organisation has not accepted it, else what holds. */
function DeclarationState({ view, api, appId, t }: { view: WarehouseView; api: WarehouseApi; appId: string | undefined; t: T }) {
    const accept = useWarehouseChange(appId, (orgId: string) => api.acceptDeclaration(orgId));
    const [refused, setRefused] = useState(false);
    const d = view.declaration;
    if (!d.required) return <p className={MUTED}>{t('studio_warehouse.declaration.managed', 'This organisation does not use zero-knowledge encryption, so sources can load without an acceptance. The declaration says what holds for the data they load.')}</p>;
    if (d.accepted) return <p className={MUTED}>{t('studio_warehouse.declaration.accepted', 'Accepted for the organisation.')}</p>;
    if (refused) return <p className={MUTED}>{t('studio_warehouse.declaration.admin_only', 'Only an administrator of the organisation can accept this declaration.')}</p>;
    return (
        <Button size="sm" busy={accept.isPending} onClick={() => accept.mutate(view.orgId as string, {
            onError: (e) => { if ((e as { status?: number }).status === 403) setRefused(true); else toast.error(refusalText(e, t)); },
        })}>{t('studio_warehouse.declaration.accept', 'Accept for the organisation')}</Button>
    );
}

function RawTables({ view, t }: { view: WarehouseView; t: T }) {
    return (
        <section aria-label={t('studio_warehouse.tables.title', 'Raw data')}>
            <h3 className="mb-1 text-sm font-medium text-[var(--text-primary)]">{t('studio_warehouse.tables.title', 'Raw data')}</h3>
            {!view.tables.length ? <p className={MUTED}>{t('studio_warehouse.tables.none', 'No raw data yet.')}</p> : (
                <ul className="flex flex-col gap-0.5 text-xs text-[var(--text-secondary)]">
                    {view.tables.map((tb) => (
                        <li key={tb.id}>{tb.name}{tb.rows !== null ? ` · ${t('studio_warehouse.tables.rows', '{n} rows', { n: tb.rows })}` : ''}</li>
                    ))}
                </ul>
            )}
        </section>
    );
}
