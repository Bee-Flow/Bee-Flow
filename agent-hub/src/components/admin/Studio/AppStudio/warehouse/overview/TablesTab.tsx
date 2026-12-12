import type { DashboardSource } from '../../creation/dashboardModel';
/**
 * Navigation for the data model, sources and transformations. The tables canvas and its inspector
 * open the same screens as the top-level tabs:
 *
 *   a model table's card       its wide screen (ModelTablePanel), in place of the cards
 *   an app table's card        the table designer, on that table (`onOpenDesigner`)
 *   a source or loaded data    the sources (SourcesTab), with that source open; "Add data" opens its wizard
 *   As list (L)                the model tables as rows with Refresh (ModelTablesSection) and the list of
 *                              what loads and reads what (DataMapList)
 *   Sources and loaded data (F) the sources and the loaded data as cards on the same canvas, with what
 *                              fills each table drawn as an arrow
 *   Access and privacy         the owner's door to who reads which table, personal data and erasure
 *                              requests, a tab of the Roles area (rbac/privacy/AccessPrivacyView)
 *   Activity                   every load and refresh and what waits for the owner (activity/ActivityView),
 *                              from the toolbar (with how many tables need the owner), from a card's status
 *                              (on that table), from the next-step line when something waits, and from a
 *                              model table's held rows
 *
 * The sources, loaded data and model tables are the owner's (collab/buildRights.ts `sources`), and only
 * while the warehouse is on; anyone else sees the app's own tables and their links. The api objects
 * are injectable (tests).
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { warehouseApi } from '@/api/studioWarehouse';
import type { WarehouseApi } from '@/api/studioWarehouse';
import { modelTablesApi } from '@/api/studioWarehouseModels';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import { activityApi as defaultActivityApi } from '@/api/studioWarehouseActivity';
import type { ActivityApi } from '@/api/studioWarehouseActivity';
import { useMayDo } from '../../collab/buildRights';
import type { DesignerTarget } from '../../tables/TablesManager';
import TablesHome from './TablesHome';
import TransformHome from './TransformHome';
import ActivityView from '../activity/ActivityView';
import DataMapList from '../map/DataMapList';
import ModelTablePanel from '../models/ModelTablePanel';
import ModelTablesSection from '../models/ModelTablesSection';
import { focusSource } from '../sourceFocus';
import SourcesTab from '../SourcesTab';
import type { SourceKind } from '../sourceWizardModel';
import type { TableCard } from './tablesMapModel';
import { useTablesMap } from './useTablesMap';


/** Which part of the Data area shows, as the assistant names it (server: dataPack/dataPackView.mts). */
export type TablesArea = 'tables' | 'sources' | 'map' | 'transform';
type Screen = { kind: 'cards' } | { kind: 'transform'; from?: string } | { kind: 'sources'; adding: SourceKind | null } | { kind: 'list' } | { kind: 'model'; id: string; making?: boolean } | { kind: 'activity'; tableId: string | null };

export interface TablesTabProps {
    appId: string | undefined;
    disabled?: boolean;
    /** The warehouse is on for this app (the sources' overview does not say it is off). */
    warehouseOn: boolean;
    /** Opens the table designer, on this table when one is given. */
    onOpenDesigner: (tableId: string | null, target?: DesignerTarget) => void;
    /** Told which part shows, so a turn of the assistant gets the tools of that part. */
    onAreaChange?: (area: TablesArea) => void;
    /** Opens Access and privacy in the Roles area (the owner's): who reads which table is set there. */
    onOpenAccess?: () => void;
    onEdit?: () => void;
    onDashboard?: (source: DashboardSource) => void;
    /** Open on the sources or the list (a link that asked for the former Sources or Map subtab). */
    initial?: { modelId: string } | 'sources' | 'list' | 'transform' | null;
    api?: ModelTablesApi;
    runsApi?: WarehouseApi;
    activityApi?: ActivityApi;
}

function areaOf(s: Screen): TablesArea {
    if (s.kind === 'sources') return 'sources';
    if (s.kind === 'list') return 'map';
    if (s.kind === 'model' || s.kind === 'transform') return 'transform';
    return 'tables';
}

function firstScreen(initial: TablesTabProps['initial'], owner: boolean): Screen {
    if (initial && typeof initial === 'object' && owner) return { kind: 'model', id: initial.modelId };
    if (initial === 'sources' && owner) return { kind: 'sources', adding: null };
    if (initial === 'transform' && owner) return { kind: 'transform' };
    return initial === 'list' ? { kind: 'list' } : { kind: 'cards' };
}

/** A card opens where its table lives: a model table on its screen, an app table in the designer, a source or its loaded data with the sources. */
function openCard(card: TableCard, to: { setScreen: (s: Screen) => void; onOpenDesigner: (id: string) => void; openSource: (id: string) => void }): void {
    if (card.kind === 'model') { to.setScreen({ kind: 'model', id: card.id }); return; }
    if (card.kind === 'app') { to.onOpenDesigner(card.id); return; }
    const source = card.kind === 'source' ? card.id : card.sourceId;
    if (source) { to.openSource(source); return; }
    to.setScreen({ kind: 'sources', adding: null });
}

/** Opens Activity (on a table when one is given): the owner's alone. */
const activityOpener = (owner: boolean, setScreen: (s: Screen) => void): ((tableId: string | null) => void) | undefined => (owner ? (tableId) => setScreen({ kind: 'activity', tableId }) : undefined);

/** A door that only the owner gets: undefined for anyone else. */
const ownersOnly = (owner: boolean, open: (() => void) | undefined): (() => void) | undefined => (owner ? open : undefined);

/** True for a key press meant for a field, or one with a modifier: the tab's own keys leave it alone. */
function typing(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement | null;
    return e.ctrlKey || e.metaKey || e.altKey || !!el?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]');
}

/** F folds the sources and loaded data in or out; L shows the list. Only while the cards show. */
function useCardKeys(on: boolean, toggleFlow: () => void, showList: () => void) {
    useEffect(() => {
        if (!on) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (typing(e)) return;
            const key = e.key.toLowerCase();
            if (key === 'f') { e.preventDefault(); toggleFlow(); }
            if (key === 'l') { e.preventDefault(); showList(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [on, toggleFlow, showList]);
}

function tableApis({ disabled = false, api = modelTablesApi, runsApi = warehouseApi, activityApi = defaultActivityApi }: TablesTabProps) {
    return { disabled, api, runsApi, activityApi };
}

const cardsOf = (read: ReturnType<typeof useTablesMap>) => read.map?.cards ?? [];

function useTableNavigation({ initial, onAreaChange }: TablesTabProps, read: ReturnType<typeof useTablesMap>, owner: boolean) {
    const [screen, setScreen] = useState<Screen>(() => firstScreen(initial, owner));
    const [includeInputs, setFlow] = useState<boolean | null>(null);
    useEffect(() => { onAreaChange?.(areaOf(screen)); }, [onAreaChange, screen]);
    const onlyInputs = !!read.map?.cards.length && read.map.cards.every((c) => c.kind === 'source' || c.kind === 'raw');
    const flow = owner && (includeInputs ?? onlyInputs);
    const toggleFlow = useCallback(() => setFlow(!flow), [flow]);
    const showList = useCallback(() => setScreen({ kind: 'list' }), []);
    useCardKeys(screen.kind === 'cards', toggleFlow, showList);
    const safeScreen: Screen = owner || screen.kind === 'list' ? screen : { kind: 'cards' };
    return { screen: safeScreen, setScreen, flow, toggleFlow, showList };
}

export default function TablesTab(props: TablesTabProps) {
    const { appId, warehouseOn, onOpenDesigner, onOpenAccess } = props;
    const { disabled, api, runsApi, activityApi } = tableApis(props);
    const { t } = useTranslation();
    const mayOwn = useMayDo('sources');
    const owner = mayOwn && warehouseOn;
    // Access and privacy does not need the warehouse on: an app of its own tables has roles and personal data too.
    const accessDoor = ownersOnly(mayOwn, onOpenAccess);
    const read = useTablesMap(api, runsApi, appId, owner);
    const { screen, setScreen, flow, toggleFlow, showList } = useTableNavigation(props, read, owner);
    const back = () => setScreen({ kind: 'cards' });
    const backButton = <Button size="sm" variant="ghost" onClick={back}>{t('studio_table.map.back', '‹ Tables')}</Button>;
    const toActivity = activityOpener(owner, setScreen);
    const openSource = (id: string) => { focusSource(id); setScreen({ kind: 'sources', adding: null }); };

    if (screen.kind === 'model') {
        const table = read.models?.tables.find((x) => x.id === screen.id);
        if (read.models && table && appId) return <ModelTablePanel key={table.id} api={api} runsApi={runsApi} appId={appId} view={read.models} table={table} disabled={disabled} onClose={back} onOpenActivity={toActivity} startMaking={screen.making === true} onOpenAccess={accessDoor} />;
    }
    if (screen.kind === 'activity') {
        return <ActivityScreen key={String(screen.tableId)} read={read} appId={appId} tableId={screen.tableId} disabled={disabled} back={backButton} api={activityApi} modelsApi={api}
            onModel={(id) => setScreen({ kind: 'model', id })} onSource={openSource} />;
    }
    const addData = (adding: SourceKind) => setScreen({ kind: 'sources', adding });
    const onMade = (id: string) => setScreen({ kind: 'model', id });
    if (screen.kind === 'sources') return (
        <div className="studio-data-content">
            <SourcesTab appId={appId} disabled={disabled} api={runsApi} startAdding={screen.adding} back={backButton}
                onConnect={() => onOpenDesigner(null, 'connectors')} onTransform={(from) => setScreen({ kind: 'transform', from })} />
        </div>
    );
    if (screen.kind === 'transform') return (
        <TransformHome read={read} appId={appId} api={api} disabled={disabled} onAdd={() => setScreen({ kind: 'sources', adding: null })}
            onMade={onMade} from={screen.from} onOpenSource={openSource} />
    );
    if (screen.kind === 'list') return <ListScreen appId={appId} disabled={disabled} api={api} runsApi={runsApi} back={backButton}
        owner={owner} onDesigner={onOpenDesigner} cards={cardsOf(read)} />;
    const open = (card: TableCard) => openCard(card, { setScreen, onOpenDesigner, openSource });
    return (
        <TablesHome read={read} owner={owner} flow={flow} appId={appId} api={api} disabled={disabled}
            onToggleFlow={toggleFlow} onList={showList} onOpen={open} onAddData={addData} onDesigner={onOpenDesigner}
            onMade={onMade} onActivity={toActivity} onMakeModel={(id) => setScreen({ kind: 'model', id, making: true })} onAccess={accessDoor} onEdit={props.onEdit} onDashboard={props.onDashboard} />
    );
}

interface ActivityScreenProps {
    read: ReturnType<typeof useTablesMap>; appId: string | undefined; tableId: string | null; disabled: boolean; back: ReactNode; api: ActivityApi; modelsApi: ModelTablesApi;
    onModel: (id: string) => void; onSource: (id: string) => void;
}

/** Activity in place of the cards; a table it names opens where it lives: a model table on its screen, a source or its loaded data with the sources. */
function ActivityScreen({ read, appId, tableId, disabled, back, api, modelsApi, onModel, onSource }: ActivityScreenProps) {
    const openId = (id: string) => {
        if (read.models?.tables.some((x) => x.id === id)) { onModel(id); return; }
        const c = read.map?.cards.find((x) => x.id === id);
        onSource(c?.kind === 'raw' && c.sourceId ? c.sourceId : id);
    };
    const tables = (read.map?.cards ?? []).filter((c) => c.kind !== 'app').map((c) => ({ id: c.id, name: c.name }));
    return <ActivityView appId={appId ?? ''} tables={tables} initialTableId={tableId} disabled={disabled} back={back} onOpen={openId} api={api} modelsApi={modelsApi} />;
}

/** As list: the model tables as rows (a row opens its screen, which then fills the area), then what loads and reads what. */
interface ListProps extends Pick<TablesTabProps, 'appId'> {
    disabled: boolean; api: ModelTablesApi; runsApi: WarehouseApi; back: ReactNode;
    owner: boolean; cards: TableCard[]; onDesigner: TablesTabProps['onOpenDesigner'];
}

function ListScreen({ appId, disabled, api, runsApi, back, owner, cards, onDesigner }: ListProps) {
    const { t } = useTranslation();
    const app = cards.filter((c) => c.kind === 'app');
    const [tableOpen, setTableOpen] = useState(false);
    return (
        <div className="flex flex-col gap-1 p-4" data-testid="tables-list">
            {tableOpen ? null : back}
            {!tableOpen && app.length ? (
                <ul className="studio-object-list" aria-label={t('app_studio.views.tables', 'Tables')}>
                    {app.map((card) => <li key={card.id}><button type="button" onClick={() => onDesigner(card.id)}>
                        <strong>{card.name}</strong>
                        {card.rows !== null ? <span>{t('studio_warehouse.models.rows', '{n} rows', { n: card.rows })}</span> : null}
                    </button></li>)}
                </ul>
            ) : null}
            {owner ? <ModelTablesSection appId={appId} disabled={disabled} api={api} runsApi={runsApi} onScreenChange={setTableOpen} /> : null}
            {owner && !tableOpen ? <DataMapList appId={appId} api={api} /> : null}
        </div>
    );
}

