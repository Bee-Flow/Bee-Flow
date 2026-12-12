import { useEffect, useState } from 'react';
import Tabs from '@/components/shared/Tabs';
import AccessMatrix from '../rbac/AccessMatrix';
import RolesManager from '../rbac/RolesManager';
import RowRuleEditor from '../rbac/RowRuleEditor';
import AccessPrivacyView from '../rbac/privacy/AccessPrivacyView';
import { takeAccessAsk } from '../rbac/privacy/accessAsk';
import BuildersTab from '../collab/BuildersTab';
import useWaitingCount, { takeBuildersAsk } from '../collab/useWaitingCount';
import { useMayDo } from '../collab/buildRights';
import { listVariables } from '../state/definitionOps';
import TablesManager from '../tables/TablesManager';
import VariablesManager from '../variables/VariablesManager';
import MeasuresView from '../measures/MeasuresView';
import TablesTab from '../warehouse/overview/TablesTab';
import type { TablesArea } from '../warehouse/overview/TablesTab';
import { useWarehouse } from '../warehouse/warehouseQueries';
import { warehouseApi } from '@/api/studioWarehouse';
import type { WarehouseApi } from '@/api/studioWarehouse';
import useTranslation from '@/hooks/useTranslation';
import { useEditorChrome } from './EditorChromeContext';
import { nOf } from '@/utils/plural';
import type { Dispatch } from 'react';
import type { AppDefinition } from '../inspector/appDefinition';
import type { AppEditorAction } from '../state/appEditorState';
import type { HeaderApp } from './header/headerModel';
import { useAppPlace } from './appPlace';
import type { RolesDirty } from './header/useHeaderView';

// The Tests view (tests/TestsView) rides in the same chunk as Data and Roles: it opens from a segment too.
export { default as TestsView } from '../tests/TestsView';

/**
 * App Studio editor — the VIEWS the header's segments open in place of the
 * canvas (Studio artboard 1b: `Bewerken · Voorvertoning · Data · Logica n ·
 * Rollen`). Data and Roles used to be modals launched from header buttons;
 * they are full-height views now, mounted by EditorHeader right after its own
 * row, so the shell only has to hide the canvas while one is open (it learns
 * which through `onViewChange`). The Logica segment is its own module
 * (editor/LogicaTab.jsx) — it fetches, so it does not belong beside two views
 * that read nothing but the definition.
 *
 *   DataView   Tables | Measures | Variables. Tables (warehouse/overview/TablesTab) shows every
 *              table as a card with lines for links; the sources, the loaded data, the model
 *              tables' screens and the list of what reads what open from it. The table designer
 *              (TablesManager, a modal that runs react-query) is mounted only while Tables shows.
 *              Measures is measures/MeasuresView. The sources and model tables are there only
 *              while the warehouse is on: the Sources overview says so (`available.code` is not
 *              `warehouse_off`), read only by the owner, who alone works with them. Both tabs
 *              read, so each is mounted only while shown. Variables is a SUBTAB here — a deviation
 *              from the artboard, which dropped it from the bar: the named
 *              values exist and formulas read them as vars.<name>. It stages
 *              nothing (every edit commits through definitionOps), so it
 *              needs no guard.
 *   RolesView  Roles | Screen access | Row rules | Access and privacy (the owner's: the access grid
 *              of every table against the roles, View as, the register of personal data and
 *              erasure requests; rbac/privacy/AccessPrivacyView, mounted only while shown, as it
 *              reads). A door from the Data area opens it (rbac/privacy/accessAsk), and a cell of
 *              an app table opens Row rules on that table and role. The other panels stay MOUNTED and
 *              are toggled with `hidden`: RolesManager and RowRuleEditor hold
 *              their edits in local draft state that only their own Save
 *              persists, so unmounting a subtab would silently throw that work
 *              away. They report through onDirtyChange so the header can
 *              guard LEAVING the view (the same "Close without saving?" the
 *              modal had).
 */

interface DataViewProps {
    app: HeaderApp;
    definition: AppDefinition | null;
    screenId: string | null;
    onCommit: (definition: AppDefinition) => void;
    dispatch: Dispatch<AppEditorAction>;
    disabled?: boolean;
    onLeave?: () => void;
    /** 'tables', 'measures' or 'variables'; the former 'sources', 'models' and 'map' still land where they went. */
    initialTab?: string;
    /** The warehouse api (tests hand in a fake). */
    warehouse?: WarehouseApi;
    /** Opens Access and privacy in the Roles area: the door on the Tables toolbar and a model table's Access tab. */
    onOpenAccess?: () => void;
}

/**
 * Whether the warehouse is on for this app: the Sources overview (the same read, and cache, as the
 * Sources tab) does not say `warehouse_off`. False while unknown, and for a builder, who reads none of it.
 */
function useWarehouseOn(api: WarehouseApi, appId: string | undefined): boolean {
    const mayOwn = useMayDo('sources');
    const q = useWarehouse(api, mayOwn ? appId : undefined);
    return !!q.data && q.data.available.code !== 'warehouse_off';
}

/** The former subtabs a link may still ask for: Sources and Map open inside Tables, Models is Measures. */
function startOf(tab: string): { tab: string; tables: 'sources' | 'list' | null } {
    if (tab === 'sources') return { tab: 'tables', tables: 'sources' };
    if (tab === 'map') return { tab: 'tables', tables: 'list' };
    if (tab === 'models') return { tab: 'measures', tables: null };
    return { tab, tables: null };
}

/**
 * The assistant reads which part of the Data area is open, so a turn here gets the data tools of that
 * part. The names are the ones the server knows (dataPack/dataPackView.mts): the Measures tab is `models`.
 */
function useReportDataArea(tab: string, tablesArea: TablesArea) {
    const reportDataArea = useEditorChrome()?.reportDataArea;
    const area = tab === 'tables' ? tablesArea : tab === 'measures' ? 'models' : tab;
    useEffect(() => {
        reportDataArea?.(area);
        return () => reportDataArea?.(null);
    }, [reportDataArea, area]);
}

export function DataView({ app, definition, screenId, onCommit, dispatch, disabled = false, onLeave, initialTab = 'tables', warehouse = warehouseApi, onOpenAccess }: DataViewProps) {
    const { t } = useTranslation();
    const [start] = useState(() => startOf(initialTab));
    const [tab, setTab] = useState(start.tab);
    const warehouseOn = useWarehouseOn(warehouse, app?.id);
    const [tablesArea, setTablesArea] = useState<TablesArea>('tables');
    useReportDataArea(tab, tablesArea);
    // The address keeps the subtab, so a reload opens it again (appPlace).
    const { reportDataTab } = useAppPlace();
    useEffect(() => { reportDataTab(tab); }, [tab, reportDataTab]);
    // The Tables tab opens on its cards; a link to the sources (the designer's Connectors tab) re-keys it there.
    const [tablesStart, setTablesStart] = useState({ screen: start.tables, n: 0 });
    // The table designer opens from a card (on that table) or from the toolbar, over the Tables tab.
    const [designer, setDesigner] = useState<{ open: boolean; tableId: string | null }>({ open: false, tableId: null });
    const variableCount = listVariables(definition).length;
    // Emptying tables is the owner's (collab/buildRights.ts `data_manage`): a builder gets no such button.
    const mayEmpty = useMayDo('data_manage');
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-editor-view="data">
            <div className="border-b px-3 border-[var(--border-default)]">
                <Tabs
                    size="sm"
                    value={tab}
                    onChange={setTab}
                    ariaLabel={t('app_studio.views.data_tabs_aria', 'Data')}
                    items={[
                        { id: 'tables', label: t('app_studio.views.tables', 'Tables') },
                        { id: 'measures', label: t('studio_table.map.measures_tab', 'Measures') },
                        { id: 'variables', label: t('app_studio.views.variables', 'Variables'), badge: variableCount || null },
                    ]}
                />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                <div hidden={tab !== 'tables'} className="flex min-h-0 flex-col">
                    {tab === 'tables' ? (
                        <>
                            <TablesTab key={tablesStart.n} appId={app?.id} disabled={disabled} warehouseOn={warehouseOn} initial={tablesStart.screen} runsApi={warehouse}
                                onAreaChange={setTablesArea} onOpenDesigner={(tableId) => setDesigner({ open: true, tableId })} onOpenAccess={onOpenAccess} />
                            {/* TablesManager is its own MODAL (it runs react-query through useAppTables, so it is
                                mounted only while this tab is shown); closing it leaves you on the cards. */}
                            <TablesManager
                                inline
                                open={designer.open}
                                focusTableId={designer.tableId}
                                onClose={() => setDesigner({ open: false, tableId: null })}
                                appId={app?.id}
                                isPublished={app.isPublished}
                                appName={app?.name}
                                canEmpty={!disabled && mayEmpty}
                                definition={definition}
                                screenId={screenId}
                                onCommit={onCommit}
                                dispatch={dispatch}
                                onOpenSources={() => { setDesigner({ open: false, tableId: null }); setTablesStart((s) => ({ screen: 'sources', n: s.n + 1 })); }}
                            />
                        </>
                    ) : null}
                </div>
                <div hidden={tab !== 'measures'}>
                    {tab === 'measures' ? <MeasuresView appId={app?.id ?? null} definition={definition} disabled={disabled} /> : null}
                </div>
                <div hidden={tab !== 'variables'} className="p-4">
                    <p className="mb-3 text-xs text-[var(--text-tertiary)]">
                        {t('app_studio.views.variables_desc', 'Named values your screens and actions share — formulas read them as vars.<name>.')}
                    </p>
                    <VariablesManager
                        definition={definition}
                        onCommit={onCommit}
                        disabled={disabled}
                        onRevealNode={({ nodeId, screenId: target }) => {
                            if (target) dispatch({ type: 'set_screen', screenId: target });
                            if (nodeId) dispatch({ type: 'select_node', nodeId });
                            onLeave?.();
                        }}
                    />
                </div>
            </div>
        </div>
    );
}

interface RolesViewProps {
    app: HeaderApp;
    definition: AppDefinition | null;
    onCommit?: (definition: AppDefinition) => void;
    onDirtyChange?: (key: keyof RolesDirty, dirty: boolean) => void;
}

export function RolesView({ app, definition, onCommit, onDirtyChange }: RolesViewProps) {
    const { t } = useTranslation();
    // A link to the app's builders (a notice that changes wait) opens the Builders tab; a door to access, Access and privacy.
    const [tab, setTab] = useState(() => (takeBuildersAsk(app?.id) ? 'builders' : takeAccessAsk(app?.id) ? 'privacy' : 'roles'));
    const waiting = useWaitingCount(app?.id);
    // Access and privacy is the owner's, as the warehouse routes it reads (server: routes/studioWarehousePrivacy.mts).
    const owner = useMayDo('sources');
    const [ruleFocus, setRuleFocus] = useState<{ tableId: string; roleKey: string; n: number } | null>(null);
    const openRule = (tableId: string, roleKey: string) => { setRuleFocus((f) => ({ tableId, roleKey, n: (f?.n ?? 0) + 1 })); setTab('rules'); };
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-editor-view="roles">
            <div className="border-b px-3 border-[var(--border-default)]">
                <Tabs
                    size="sm"
                    value={tab}
                    onChange={setTab}
                    ariaLabel={t('app_studio.views.roles_tabs_aria', 'Roles and access')}
                    items={[
                        { id: 'roles', label: t('app_studio.views.roles', 'Roles') },
                        { id: 'access', label: t('app_studio.views.screen_access', 'Screen access') },
                        { id: 'rules', label: t('app_studio.views.row_rules', 'Row rules') },
                        { id: 'builders', label: t('studio_builders.title', 'Builders'), badge: waiting ? <span data-testid="builders-tab-badge" aria-label={nOf(t, 'studio_builders.waiting_badge', waiting, '{count} waiting for you', '{count} waiting for you')}>{waiting}</span> : null },
                        ...(owner ? [{ id: 'privacy', label: t('studio_privacy.tab', 'Access and privacy') }] : []),
                    ]}
                />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <p className="mb-3 text-xs text-[var(--text-tertiary)]">
                    {t('app_studio.views.roles_desc', 'Decide who gets which role, what each role sees, and which rows they can touch.')}
                </p>
                <div hidden={tab !== 'roles'}>
                    <RolesManager
                        appId={app?.id}
                        definition={definition}
                        onCommit={onCommit}
                        onDirtyChange={(d) => onDirtyChange?.('roles', d)}
                    />
                </div>
                <div hidden={tab !== 'access'}>
                    <AccessMatrix appId={app?.id} definition={definition} onCommit={onCommit} />
                </div>
                <div hidden={tab !== 'rules'}>
                    <RowRuleEditor
                        appId={app?.id}
                        focus={ruleFocus}
                        onDirtyChange={(d) => onDirtyChange?.('rules', d)}
                    />
                </div>
                {tab === 'builders' && app?.id ? <BuildersTab appId={app.id} definition={definition} /> : null}
                {tab === 'privacy' && owner && app?.id ? <AccessPrivacyView appId={app.id} appName={app.name ?? ''} onOpenAppRule={openRule} /> : null}
            </div>
        </div>
    );
}
