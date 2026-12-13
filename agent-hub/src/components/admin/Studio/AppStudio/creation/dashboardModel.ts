import { drillFields, isDateColumn } from '@shared/appDefinition/dashboardInteractions.mjs';
import { DASHBOARD_MEASURES, canDisplay, canGroup, canSplitReport, canSum, dashboardIssue, dashboardParts, type Metric } from '@shared/appDefinition/dashboard.mjs';
import { untouchedDefaultScreen } from '@shared/appDefinition/definitionOps.mjs';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { TableColumn } from '../inspector/aiFieldMatching';
import type { AppDefinition } from '../inspector/appDefinition';
import { addScreen, collectIds, findScreen, insertNode, updateScreen } from '../state/definitionOps';
import { makeNode } from '../state/generators';

export interface DashboardSource { id: string; name: string; fields: TableColumn[]; metrics?: Metric[] }
export type DashboardSpec = Parameters<typeof dashboardParts>[1];

export function dashboardGroups(table: DashboardSource, measures?: string[]) {
    if (!measures) return table.fields.filter(canGroup);
    const metrics = table.metrics?.filter((m) => measures.includes(m.key)) ?? [];
    return table.fields.filter((field) => canSplitReport(field, metrics));
}

/** Recheck the time level when a measure is added, without disturbing other choices. */
export function chooseMetrics(table: DashboardSource, spec: DashboardSpec, measures: string[]): Partial<DashboardSpec> {
    if (!spec.groupBy || dashboardGroups(table, measures).some((f) => f.key === spec.groupBy)) return { measures };
    return { measures, groupBy: undefined, chart: undefined };
}

/** Drop only settings that no longer make sense after changing fields, measures or the chart. */
export function changeDashboard(table: DashboardSource, spec: DashboardSpec, change: Partial<DashboardSpec>): DashboardSpec {
    const next = { ...spec, ...change };
    if (next.drillBy && !drillFields(table, next).some((f) => f.key === next.drillBy)) delete next.drillBy;
    if (next.relativePeriod && !table.fields.some((f) => next.filters?.includes(f.key) && isDateColumn(f))) delete next.relativePeriod;
    return next;
}

export function defaultDashboard(table: DashboardSource): DashboardSpec {
    const measures = table.metrics?.slice(0, DASHBOARD_MEASURES).map((m) => m.key);
    const groups = dashboardGroups(table, measures);
    const group = groups.find((f) => f.type === 'select')
        ?? groups.find((f) => f.type === 'date' || f.type === 'datetime')
        ?? groups.find((f) => f.type === 'relation')
        ?? groups.find((f) => f.type === 'bool');
    if (measures) return { measures, groupBy: group?.key ?? groups[0]?.key };
    return {
        columns: table.fields.filter(canDisplay).slice(0, 5).map((field) => field.key),
        value: table.fields.find(canSum)?.key,
        groupBy: group?.key,
    };
}

const displayName = (item?: { name?: string; key: string }) => item?.name || item?.key || '';

export function dashboardLabels(table: DashboardSource, spec: DashboardSpec, t: TranslateFn) {
    const value = table.fields.find((f) => f.key === spec.value);
    const group = table.fields.find((f) => f.key === spec.groupBy);
    const column = displayName(value);
    const count = t('studio_workspace.dashboard_count', 'Records');
    const total = t('studio_workspace.dashboard_total', 'Total {column}', { column });
    const lead = table.metrics?.find((metric) => metric.key === spec.measures?.[0]);
    const label = displayName(lead) || (value ? total : count);
    const dimension = displayName(group);
    const chart = group?.type === 'date' || group?.type === 'datetime'
        ? t('studio_workspace.dashboard_time', '{label} by month', { label })
        : t('studio_workspace.dashboard_groups', '{label} by {dimension} · Top 10', { label, dimension });
    return {
        count, total, chart,
        average: t('studio_workspace.dashboard_avg', 'Average {column}', { column }),
        empty: t('studio_workspace.dashboard_empty', 'No records to show.'),
    };
}

/** A single immutable history entry. Reuse an untouched Home, keeping its id and any role gates. */
export function addDashboard(definition: AppDefinition, table: DashboardSource, name: string, spec: DashboardSpec) {
    if (!name.trim() || dashboardIssue(table, spec)) return null;
    const fresh = untouchedDefaultScreen(definition);
    const target = fresh?.sections?.[0]?.id
        ? { def: definition, screenId: fresh.id }
        : addScreen(definition, { name });
    const screenId: string = target.screenId;
    const parentId = findScreen(target.def, screenId)?.sections?.[0]?.id;
    let def: AppDefinition = updateScreen(target.def, screenId, { name: name.trim(), kind: 'dashboard', icon: 'ChartNoAxesCombined', maxWidth: 'wide' });
    const ids = collectIds(def);
    for (const part of dashboardParts(table, spec, name, screenId)) {
        const node = makeNode(part.type, ids, part.props);
        if (!node) return null;
        node.style = { ...node.style, ...part.style };
        const inserted = insertNode(def, { parentId, screenId, node });
        if (!inserted.nodeId) return null;
        def = inserted.def;
    }
    return { def, screenId };
}
