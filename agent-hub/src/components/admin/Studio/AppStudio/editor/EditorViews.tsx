import { useDashboardEditor } from '../creation/DashboardModal';
import { useCallback, useEffect, useState } from 'react';
import { Braces, Cable, ChartNoAxesCombined, ChartSpline, ListChecks, Table2, Workflow } from 'lucide-react';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import type { DesignerTarget } from '../tables/TablesManager';
import '../warehouse/workspace.css';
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
import AnalysisView from '../analytics/AnalysisView';
import BusinessRulesView from '../businessRules/BusinessRulesView';
import { invalidateTestResults } from '../tests/testsApi';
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
 *   DataView has a direct workspace for sources and one for transformations when the owner can
 *   use the warehouse. It keeps the assistant's scope separate from the bookmarked workspace.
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
    /** A Data workspace from appPlace, including the previous 'models' and 'map' addresses. */
    initialTab?: string;
    /** The warehouse api (tests hand in a fake). */
    warehouse?: WarehouseApi;
    /** Opens Access and privacy in the Roles area: the door on the Tables toolbar and a model table's Access tab. */
    onOpenAccess?: () => void;
}

type Start = { modelId: string } | 'sources' | 'transform' | 'list' | null;
const sectionOf = (tab: string): Start => tab === 'map' ? 'list' : tab === 'sources' || tab === 'transform' ? tab : null;

/** A link to "models" from an earlier version still opens Measures. */
function useDataNavigation(initial: string, warehouseOn: boolean, pending: boolean) {
    const [tab, select] = useState(initial === 'models' ? 'measures' : initial);
    const [start, setStart] = useState<{ screen: Start; key: number }>({ screen: sectionOf(initial), key: 0 });
    const [area, setArea] = useState<TablesArea>('tables');
    const { reportDataTab } = useAppPlace();
    const reportDataArea = useEditorChrome()?.reportDataArea;
    const available = warehouseOn || pending;
    const active = !available && sectionOf(tab) ? 'tables' : tab;
    // Analysis builds screens and actions. Its assistant needs the full builder, not the table-only tools.
    const focus = dataFocus(active, area);
    useEffect(() => { reportDataTab(active); }, [active, reportDataTab]);
    useEffect(() => {
        reportDataArea?.(focus, active);
        return () => reportDataArea?.(null);
    }, [reportDataArea, focus, active]);
    const go = (to: string, modelId?: string) => {
        select(to);
        setStart((cur) => ({ screen: modelId ? { modelId } : sectionOf(to), key: cur.key + 1 }));
    };
    const show = useCallback((next: TablesArea) => { setArea(next); select(next); }, []);
    return { active, go, show, key: start.key, initial: available ? start.screen : null };
}

function showTables(tab: string, loading: boolean) {
    return !loading && !['measures', 'variables', 'analysis', 'business-rules'].includes(tab);
}

function dataFocus(tab: string, area: TablesArea) {
    if (tab === 'analysis') return null;
    if (tab === 'business-rules') return 'tables';
    if (tab === 'measures') return 'models';
    if (tab === 'variables') return tab;
    return area === 'transform' ? 'tables' : area;
}

function DataNavigation({ active, go, warehouseOn, count }: { active: string; go: (to: string) => void; warehouseOn: boolean; count: number }) {
    const { t } = useTranslation();
    const rules = useMayDo('data_manage');
    return (
        <Tabs value={active === 'map' ? 'tables' : active} onChange={go} ariaLabel={t('app_studio.views.data_tabs_aria', 'Data')}
            className="studio-data-nav" items={[
                { id: 'tables', label: t('app_studio.views.tables', 'Tables'), icon: <Table2 size={16} aria-hidden /> },
                ...(rules ? [{ id: 'business-rules', label: t('studio_business_rules.title', 'Business rules'), icon: <ListChecks size={16} aria-hidden /> }] : []),
                ...(warehouseOn ? [
                    { id: 'sources', label: t('studio_workspace.sources', 'Sources'), icon: <Cable size={16} aria-hidden /> },
                    { id: 'transform', label: t('studio_workspace.transform', 'Transform'), icon: <Workflow size={16} aria-hidden /> },
                ] : []),
                { id: 'measures', label: t('studio_table.map.measures_tab', 'Measures'), icon: <ChartNoAxesCombined size={16} aria-hidden /> },
                { id: 'analysis', label: t('studio_analysis.tab', 'Analysis'), icon: <ChartSpline size={16} aria-hidden /> },
                { id: 'variables', label: t('app_studio.views.variables', 'Variables'), badge: count || null, icon: <Braces size={16} aria-hidden /> },
            ]} />
    );
}

export function DataView({ app, definition, screenId, onCommit, dispatch, disabled = false, onLeave, initialTab = 'tables', warehouse = warehouseApi, onOpenAccess }: DataViewProps) {
    const { t } = useTranslation();
    const mayOwn = useMayDo('sources');
    const mayEmpty = useMayDo('data_manage');
    const { client } = useOptionalQueryClient();
    const q = useWarehouse(warehouse, mayOwn ? app.id : undefined);
    const warehouseOn = mayOwn && !!q.data && q.data.available.code !== 'warehouse_off';
    const nav = useDataNavigation(initialTab, warehouseOn, q.isLoading);
    const dashboard = useDashboardEditor({
        appId: app.id, definition, disabled,
        onCreate: (def, id) => {
            onCommit(def);
            dispatch({ type: 'set_screen', screenId: id });
            onLeave?.();
        },
    });
    const [designer, setDesigner] = useState<{ tableId: string | null; target?: DesignerTarget } | null>(null);
    const close = () => {
        setDesigner(null);
        // A row, field or connection may have changed, even without a new definition version.
        for (const key of ['studio-warehouse-models', 'studio-warehouse', 'studio-app-tables', 'studio-app-schema', 'studio-app-data']) {
            void client.invalidateQueries({ queryKey: [key, app.id] });
        }
        void invalidateTestResults(client, app.id);
    };
    return (
        <div className="studio-data flex min-h-0 min-w-0 flex-1 flex-col" data-editor-view="data">
            <DataNavigation active={nav.active} go={nav.go} warehouseOn={warehouseOn} count={listVariables(definition).length} />
            <div className="studio-data-page min-h-0 flex-1 overflow-y-auto">
                {nav.active === 'business-rules' && <BusinessRulesView key={app.id} appId={app.id} definition={definition}
                    disabled={disabled} onTables={() => nav.go('tables')} />}
                {nav.active === 'measures' ? <MeasuresView onDashboard={dashboard.open} onTables={() => nav.go('tables')} appId={app.id} definition={definition} disabled={disabled} /> : null}
                {nav.active === 'analysis' && <AnalysisView key={app.id} appId={app.id} definition={definition} screenId={screenId}
                    disabled={disabled} onTables={() => nav.go('tables')} onInsert={(next, nodeId, targetScreenId) => {
                        onCommit(next);
                        if (targetScreenId !== screenId) dispatch({ type: 'set_screen', screenId: targetScreenId });
                        dispatch({ type: 'select_node', nodeId });
                        onLeave?.();
                    }} />}
                <div hidden={nav.active !== 'variables'} className="mx-auto max-w-5xl p-5">
                    <p className="mb-3 text-sm text-[var(--text-secondary)]">
                        {t('app_studio.views.variables_desc', 'Named values your screens and actions share — formulas read them as vars.<name>.')}
                    </p>
                    <VariablesManager definition={definition} onCommit={onCommit} disabled={disabled}
                        onRevealNode={({ nodeId, screenId: target }) => {
                            if (target) dispatch({ type: 'set_screen', screenId: target });
                            if (nodeId) dispatch({ type: 'select_node', nodeId });
                            onLeave?.();
                        }} />
                </div>
                {showTables(nav.active, q.isLoading) ? (
                    <TablesTab key={nav.key} appId={app.id} disabled={disabled} warehouseOn={warehouseOn} initial={nav.initial} runsApi={warehouse}
                        onEdit={onLeave} onDashboard={dashboard.open} onAreaChange={nav.show} onOpenDesigner={(tableId, target) => setDesigner({ tableId, target })} onOpenAccess={onOpenAccess} />
                ) : null}
                {dashboard.modal}
                {designer ? (
                    <TablesManager open focusTableId={designer.tableId} startAt={designer.target}
                        onClose={close} appId={app.id} isPublished={app.isPublished} appName={app.name}
                        canEmpty={!disabled && mayEmpty} definition={definition} screenId={screenId} onCommit={onCommit} dispatch={dispatch}
                        onOpenModel={warehouseOn ? (tableId) => { close(); nav.go('transform', tableId); } : undefined}
                        onGenerated={onLeave} onOpenSources={warehouseOn ? () => { close(); nav.go('sources'); } : undefined} />
                ) : null}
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
