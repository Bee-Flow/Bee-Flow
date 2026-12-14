import { dashboardMetrics } from '@shared/appDefinition/dashboard.mjs';
import { dashboardControls, interactionIssue } from '@shared/appDefinition/dashboardInteractions.mjs';
import type { AppTable } from '../bi/useAppTables';
import { changeDashboard, type DashboardSource, type DashboardSpec } from '../creation/dashboardModel';
import { stableStringify } from '../runtime/resolveBinding.helpers';
import { collectIds, insertNode, removeNode, updateNodeProps } from '../state/definitionOps';
import { makeNode } from '../state/generators';
import type { AppDefinition, AppNode, AppScreen } from './appDefinition';

type Binding = Record<string, unknown>;
type Visual = { id: string; key: string; binding: Binding };
interface Layout {
    screenId: string;
    parentId: string;
    bar?: AppNode;
    chart?: AppNode;
    visuals: Visual[];
    measures?: string[];
    tableId?: string;
}

const object = (v: unknown): v is Binding => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((m) => typeof m === 'string');
const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);

function readVisuals(nodes: AppNode[]): Visual[] | null {
    const out: Visual[] = [];
    for (const node of nodes) {
        const key = node.type === 'stat' ? 'value' : 'source';
        const binding = node.props?.[key];
        if (!object(binding) || !['stat', 'chart', 'data_grid'].includes(node.type)) return null;
        out.push({ id: node.id, key, binding });
    }
    return out;
}

function customBar(bar: AppNode) {
    return bar.visible === false || bar.visibleWhen || bar.enabledWhen || bar.computed || bar.visibleToRoles?.length
        || bar.readOnly || bar.onChange || bar.onClick || bar.repeat || bar.forEach || bar.validations?.length;
}

/** Recognise the native layout without adding private flags to the published definition. */
export function filterLayout(screen: AppScreen | null | undefined): Layout | null {
    if (screen?.kind !== 'dashboard' || screen.sections?.length !== 1) return null;
    const section = screen.sections[0];
    const [header, ...nodes] = section.children ?? [];
    if (!section.id || header?.type !== 'page_header') return null;
    const bar = nodes[0]?.type === 'filter_bar' ? nodes.shift() : undefined;
    if (bar && customBar(bar)) return null;
    return visualLayout(screen.id, section.id, bar, nodes);
}

function visualLayout(screenId: string, parentId: string, bar: AppNode | undefined, nodes: AppNode[]): Layout | null {
    const chart = nodes.find((n) => n.type === 'chart');
    const visuals = readVisuals(nodes);
    if (!visuals?.length || nodes[0].type !== 'stat' || nodes.filter((n) => n.type === 'chart').length > 1) return null;
    const layout = { screenId, parentId, bar, chart, visuals };
    const last = visuals.at(-1)!.binding;
    if (last.kind === 'measures') return reportLayout(layout);
    if (last.kind !== 'records' || typeof last.tableId !== 'string') return null;
    return visuals.every(({ binding }) => binding.tableId === last.tableId && (binding.kind === 'records' || binding.kind === 'aggregate'))
        ? { ...layout, tableId: last.tableId } : null;
}

function reportLayout(layout: Layout) {
    const measures = new Set<string>();
    for (const { binding } of layout.visuals) {
        if (binding.kind !== 'measures' || !keys(binding.measures)) return null;
        for (const key of binding.measures) measures.add(key);
    }
    return { ...layout, measures: [...measures] };
}

function tableFor(layout: Layout, tables: AppTable[], measures: unknown): DashboardSource | null {
    for (const table of tables) {
        if (!table.fields || table.layer === 'raw') continue;
        const metrics = dashboardMetrics(table, measures);
        if (layout.measures ? layout.measures.every((k) => metrics.some((m) => m.key === k)) : table.id === layout.tableId) {
            return { id: table.id, fields: table.fields, name: table.name ?? table.key, metrics };
        }
    }
    return null;
}

const splitKey = (v: unknown) => {
    if (!object(v)) return;
    const key = v.path ?? v.field ?? v.date;
    return typeof key === 'string' ? key : undefined;
};

function specFor({ chart, bar, measures }: Layout): DashboardSpec {
    const source = chart?.props?.source;
    const by = object(source) ? source.by : null;
    const groupBy = Array.isArray(by) ? splitKey(by[0]) : undefined;
    const levels = chart?.props?.drill;
    const drillBy = Array.isArray(levels) ? splitKey(levels[1]) : undefined;
    const fields = Array.isArray(bar?.props?.fields) ? bar.props.fields.filter(object) : [];
    const filters = fields.flatMap((f) => typeof f.path === 'string' ? [f.path] : []);
    const relativePeriod = fields.some((f) => f.type === 'relativeDate');
    return { measures, filters, groupBy, drillBy, relativePeriod };
}

type Controls = ReturnType<typeof dashboardControls>;

/** Leave custom controls, chart levels and hand-authored query conditions to the component inspector. */
function managed(layout: Layout, controls: Controls) {
    const { bar, chart, visuals } = layout;
    if (bar && bar.props?.target !== controls.props.target) return false;
    const fields: unknown = bar?.props?.fields ?? [];
    if (!Array.isArray(fields) || fields.length !== controls.props.fields.length) return false;
    if (!fields.every((field, i) => object(field) && same({ options: [], ...field }, { options: [], ...controls.props.fields[i] }))) return false;
    if (!same(chart?.props?.drill ?? [], controls.drill)) return false;
    return !!layout.measures || visuals.every((v) => same(v.binding.filter ?? [], controls.filters));
}

export function editableFilters(layout: Layout, tables: AppTable[], measures?: unknown) {
    const table = tableFor(layout, tables, measures);
    if (!table) return null;
    const spec = specFor(layout);
    if (interactionIssue(table, spec) || !managed(layout, dashboardControls(table, spec, layout.screenId))) return null;
    return { table, spec, layout };
}

function changeBar(def: AppDefinition, { bar, screenId, parentId }: Layout, props: Controls['props']): AppDefinition | null {
    if (bar) return props.fields.length ? updateNodeProps(def, bar.id, props) : removeNode(def, bar.id);
    if (!props.fields.length) return def;
    const node = makeNode('filter_bar', collectIds(def), props);
    if (!node) return null;
    const next = insertNode(def, { parentId, screenId, node, index: 1 });
    return next.nodeId ? next.def : null;
}

/** One undo step. Only generated filter rules and drill settings change, never the data model. */
export function updateDashboardFilters(def: AppDefinition, state: NonNullable<ReturnType<typeof editableFilters>>, change: Partial<DashboardSpec>): AppDefinition {
    const { table, layout } = state;
    const spec = changeDashboard(table, state.spec, change);
    if (interactionIssue(table, spec)) return def;
    const { filters, props, drill } = dashboardControls(table, spec, layout.screenId);
    const changed = changeBar(def, layout, props);
    if (!changed) return def;
    let next = changed;
    if (layout.measures) {
        return layout.chart ? updateNodeProps(next, layout.chart.id, { drill: drill.length ? drill : undefined }) : next;
    }
    for (const { id, key, binding } of layout.visuals) {
        const source = { ...binding };
        if (filters.length) source.filter = filters;
        else delete source.filter;
        next = updateNodeProps(next, id, { [key]: source });
    }
    return next;
}
