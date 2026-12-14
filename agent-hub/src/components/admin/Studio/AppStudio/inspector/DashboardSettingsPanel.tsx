import { Link2, ListFilter } from 'lucide-react';
import { Button } from '@/ui/Button';
import useTranslation from '@/hooks/useTranslation';
import useAppTables from '../bi/useAppTables';
import DashboardInteractions from '../creation/DashboardInteractions';
import useMeasureModel from '../measures/useMeasureModel';
import { editableFilters, filterLayout, updateDashboardFilters } from './dashboardFilters';
import { DashboardStyles } from '../creation/DashboardAppearance';
import '../creation/dashboard.css';
import { updateNodeProps } from '../state/definitionOps';
import { SectionTitle } from './AiBrowsingSettings';
import type { AppNode, AppScreen } from './appDefinition';
import { dashboardSettings, labelledSource, relationColumns, styleDashboard } from './dashboardSettings';
import type { ThemePanelProps } from './ThemePanel.types';

interface PanelProps extends ThemePanelProps {
    screen: AppScreen | null;
    appId: string | null;
}

function DisplayNames({ grid, appId, definition, onCommit }: Pick<PanelProps, 'appId' | 'definition' | 'onCommit'> & { grid: AppNode }) {
    const { t } = useTranslation();
    const { tables } = useAppTables(appId);
    const source = labelledSource(grid, tables);
    if (!source) return null;
    return (
        <Button size="sm" type="button" icon={Link2} onClick={() => onCommit(updateNodeProps(definition, grid.id, { source }))}>
            {t('studio_workspace.dashboard_names', 'Show linked record names')}
        </Button>
    );
}

function FilterOptions({ appId, definition, onCommit, disabled, layout }: PanelProps & { layout: NonNullable<ReturnType<typeof filterLayout>> }) {
    const { t } = useTranslation();
    const { tables } = useAppTables(appId);
    const model = useMeasureModel(layout.measures ? appId : null);
    const state = editableFilters(layout, tables, model.data?.measures);
    if (!state) return null;
    return (
        <details className="studio-report-edit">
            <summary><ListFilter size={15} aria-hidden />{t('studio_workspace.dashboard_filters', 'Filters')}</summary>
            <fieldset disabled={disabled} className="studio-report-controls studio-report-inspector">
                <DashboardInteractions table={state.table} spec={state.spec} patch={(change) => onCommit(updateDashboardFilters(definition, state, change))} />
            </fieldset>
        </details>
    );
}

export function DashboardSettingsPanel({ screen, appId, definition, onCommit, disabled }: PanelProps) {
    const { t } = useTranslation();
    const settings = dashboardSettings(screen);
    const layout = filterLayout(screen);
    const controls = appId && layout ? <FilterOptions {...{ appId, screen, definition, onCommit, disabled, layout }} /> : null;
    if (!settings) return controls;
    const { charts, parts, spec } = settings;
    return (
        <section>
            <SectionTitle>{t('studio_workspace.dashboard_options', 'Dashboard style')}</SectionTitle>
            <fieldset className="studio-report-controls studio-report-inspector" disabled={disabled}>
                <DashboardStyles spec={spec} charts={charts} patch={(changes) => onCommit(styleDashboard(definition, parts, changes))} />
                {appId && relationColumns(parts.grid).length > 0 &&
                    <DisplayNames grid={parts.grid} appId={appId} definition={definition} onCommit={onCommit} />}
            </fieldset>
            {controls}
        </section>
    );
}
