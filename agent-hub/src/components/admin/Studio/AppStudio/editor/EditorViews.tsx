import { useState } from 'react';
import Tabs from '@/components/shared/Tabs';
import AccessMatrix from '../rbac/AccessMatrix';
import RolesManager from '../rbac/RolesManager';
import RowRuleEditor from '../rbac/RowRuleEditor';
import BuildersTab from '../collab/BuildersTab';
import useWaitingCount, { takeBuildersAsk } from '../collab/useWaitingCount';
import { useMayDo } from '../collab/buildRights';
import { listVariables } from '../state/definitionOps';
import TablesManager from '../tables/TablesManager';
import VariablesManager from '../variables/VariablesManager';
import SourcesTab from '../warehouse/SourcesTab';
import MeasuresView from '../measures/MeasuresView';
import useTranslation from '@/hooks/useTranslation';
import { nOf } from '@/utils/plural';
import type { Dispatch } from 'react';
import type { AppDefinition } from '../inspector/appDefinition';
import type { AppEditorAction } from '../state/appEditorState';
import type { HeaderApp } from './header/headerModel';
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
 *   DataView   Tables | Sources | Models | Variables. Models (measures/MeasuresView)
 *              reads the data model, so like Sources it is mounted only while shown.
 *              Tables is TablesManager — it runs
 *              react-query (useAppTables), so it is mounted only while the
 *              view is open and the QueryClient stays optional for the rest of
 *              the editor chrome. Sources (warehouse/SourcesTab) lists the
 *              sources that load raw tables with every run of them; it reads,
 *              so it is mounted only while it is the shown subtab, and the
 *              Connectors tab of the table designer links to it. Variables is a SUBTAB here — a deviation
 *              from the artboard, which dropped it from the bar: the named
 *              values exist and formulas read them as vars.<name>. It stages
 *              nothing (every edit commits through definitionOps), so it
 *              needs no guard.
 *   RolesView  Roles | Screen access | Row rules. The panels stay MOUNTED and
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
    /** 'tables', 'sources', 'models' or 'variables'. */
    initialTab?: string;
}

export function DataView({ app, definition, screenId, onCommit, dispatch, disabled = false, onLeave, initialTab = 'tables' }: DataViewProps) {
    const { t } = useTranslation();
    const [tab, setTab] = useState(initialTab);
    // The table designer opens with the view (it IS the Tables subtab), but
    // closing it must not close the view — see the comment at its mount.
    const [designerOpen, setDesignerOpen] = useState(initialTab === 'tables');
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
                        { id: 'sources', label: t('studio_warehouse.tab', 'Sources') },
                        { id: 'models', label: t('studio_measures.models', 'Models') },
                        { id: 'variables', label: t('app_studio.views.variables', 'Variables'), badge: variableCount || null },
                    ]}
                />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                <div hidden={tab !== 'tables'} className="p-4">
                    <p className="mb-3 text-xs text-[var(--text-tertiary)]">
                        {t('app_studio.views.tables_desc', 'The tables this app stores its rows in — fields, relationships and the rows themselves.')}
                    </p>
                    <button
                        type="button"
                        onClick={() => setDesignerOpen(true)}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]"
                    >
                        {t('app_studio.views.open_table_designer', 'Open the table designer')}
                    </button>
                    {/* TablesManager is still its own MODAL (it runs react-query
                        through useAppTables, so it is mounted only while this
                        subtab is shown). `inline` asks it to drop that chrome
                        and lay itself out in the view — it ignores the prop
                        today and Track P3 lands it; until then, closing the
                        designer leaves you IN the Data view rather than
                        bouncing back to the canvas, so Variables stays
                        reachable. */}
                    {tab === 'tables' ? (
                        <TablesManager
                            inline
                            open={designerOpen}
                            onClose={() => setDesignerOpen(false)}
                            appId={app?.id}
                            isPublished={app.isPublished}
                            appName={app?.name}
                            canEmpty={!disabled && mayEmpty}
                            definition={definition}
                            screenId={screenId}
                            onCommit={onCommit}
                            dispatch={dispatch}
                            onOpenSources={() => { setDesignerOpen(false); setTab('sources'); }}
                        />
                    ) : null}
                </div>
                <div hidden={tab !== 'sources'} className="p-4">
                    {tab === 'sources' ? <SourcesTab appId={app?.id} disabled={disabled} /> : null}
                </div>
                <div hidden={tab !== 'models'} className="flex min-h-0 flex-1 flex-col">
                    {tab === 'models' ? <MeasuresView appId={app?.id ?? null} definition={definition} disabled={disabled} /> : null}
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
    // A link to the app's builders (a notice that changes wait) opens the Builders tab.
    const [tab, setTab] = useState(() => (takeBuildersAsk(app?.id) ? 'builders' : 'roles'));
    const waiting = useWaitingCount(app?.id);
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
                        onDirtyChange={(d) => onDirtyChange?.('rules', d)}
                    />
                </div>
                {tab === 'builders' && app?.id ? <BuildersTab appId={app.id} definition={definition} /> : null}
            </div>
        </div>
    );
}
