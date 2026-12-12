import { canDisplay, canGroup, canSum, dashboardIssue, dashboardParts } from '@shared/appDefinition/dashboard.mjs';
import { untouchedDefaultScreen } from '@shared/appDefinition/definitionOps.mjs';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { TableColumn } from '../inspector/aiFieldMatching';
import type { AppDefinition } from '../inspector/appDefinition';
import { addScreen, collectIds, findScreen, insertNode, updateScreen } from '../state/definitionOps';
import { makeNode } from '../state/generators';

export interface DashboardSource { id: string; name: string; fields: TableColumn[] }
export type DashboardSpec = Parameters<typeof dashboardParts>[1];

export function defaultDashboard(table: DashboardSource): DashboardSpec {
    const groups = table.fields.filter(canGroup);
    const group = groups.find((f) => f.type === 'select')
        ?? groups.find((f) => f.type === 'date' || f.type === 'datetime')
        ?? groups.find((f) => f.type === 'bool');
    return {
        columns: table.fields.filter(canDisplay).slice(0, 5).map((field) => field.key),
        value: table.fields.find(canSum)?.key,
        groupBy: group?.key,
    };
}

export function dashboardLabels(table: DashboardSource, spec: DashboardSpec, t: TranslateFn) {
    const value = table.fields.find((f) => f.key === spec.value);
    const group = table.fields.find((f) => f.key === spec.groupBy);
    const column = value?.name || value?.key || '';
    const count = t('studio_workspace.dashboard_count', 'Records');
    const total = t('studio_workspace.dashboard_total', 'Total {column}', { column });
    const label = value ? total : count;
    const dimension = group?.name || group?.key || '';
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
    for (const part of dashboardParts(table, spec, name)) {
        const node = makeNode(part.type, ids, part.props);
        if (!node) return null;
        node.style = { ...node.style, ...part.style };
        const inserted = insertNode(def, { parentId, screenId, node });
        if (!inserted.nodeId) return null;
        def = inserted.def;
    }
    return { def, screenId };
}
