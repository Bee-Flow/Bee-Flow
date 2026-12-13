import { DASHBOARD_FRAMES, DASHBOARD_HEADINGS, dashboardFields, dashboardFrame, displayExpansions } from '@shared/appDefinition/dashboard.mjs';
import type { AppTable } from '../bi/useAppTables';
import type { DashboardSpec } from '../creation/dashboardModel';
import { updateNodeProps, updateNodeStyle } from '../state/definitionOps';
import type { AppDefinition, AppNode, AppScreen } from './appDefinition';

type Plot = NonNullable<DashboardSpec['chart']>;
type Parts = { header: AppNode; chart: AppNode; grid: AppNode };

function layoutOf(chart: AppNode, grid: AppNode): DashboardSpec['layout'] {
    if (chart.style?.span === 5 && grid.style?.span === 7) return 'split';
    if (chart.style?.span === 12 && grid.style?.span === 12) return 'stacked';
    return undefined;
}

function plotOf(chart: AppNode): Plot | undefined {
    const kind = chart.props?.chartType;
    if (kind === 'area' || kind === 'line') return kind;
    if (kind === 'bar') return chart.props?.orientation === 'horizontal' ? 'bars' : 'columns';
    return undefined;
}

/** Only an unambiguous, adjacent chart/grid pair. A custom arrangement stays in the node inspector. */
function dashboardParts(nodes: AppNode[]): Parts | null {
    const [header, ...rest] = nodes;
    const chart = rest.at(-2);
    const grid = rest.at(-1);
    if (header?.type !== 'page_header' || chart?.type !== 'chart' || grid?.type !== 'data_grid') return null;
    if (rest.slice(0, -2).some((n, i) => n.type !== 'stat' && (i !== 0 || n.type !== 'filter_bar'))) return null;
    return { header, chart, grid };
}

export function dashboardSettings(screen?: AppScreen | null) {
    if (screen?.kind !== 'dashboard' || screen.sections?.length !== 1) return null;
    const parts = dashboardParts(screen.sections[0].children ?? []);
    if (!parts) return null;
    const { chart, grid, header } = parts;
    const plot = plotOf(chart);
    if (!plot) return null;
    const charts: Plot[] = plot === 'area' || plot === 'line' ? ['area', 'line'] : ['bars', 'columns'];
    const heading = DASHBOARD_HEADINGS.find((key) => key === header.props?.look);
    const framing = DASHBOARD_FRAMES.find((key) => [chart, grid].every((n) => (n.props?.framed === true) === dashboardFrame(key).framed));
    const spec = { layout: layoutOf(chart, grid), heading, chart: plot, framing };
    return { spec, parts, charts };
}

/** A single undo entry. Keep bindings, formatting, events and role gates exactly where they are. */
export function styleDashboard(def: AppDefinition, { header, chart, grid }: Parts, changes: DashboardSpec): AppDefinition {
    let next = def;
    if (changes.heading) next = updateNodeProps(next, header.id, { look: changes.heading });
    if (changes.chart === 'area' || changes.chart === 'line') {
        next = updateNodeProps(next, chart.id, { chartType: changes.chart });
    } else if (changes.chart) {
        next = updateNodeProps(next, chart.id, { orientation: changes.chart === 'bars' ? 'horizontal' : 'vertical' });
    }
    if (changes.framing) {
        const frame = dashboardFrame(changes.framing);
        next = updateNodeProps(next, chart.id, frame);
        next = updateNodeProps(next, grid.id, frame);
    }
    if (changes.layout) {
        const split = changes.layout === 'split';
        next = updateNodeStyle(next, chart.id, { span: split ? 5 : 12 });
        next = updateNodeStyle(next, grid.id, { span: split ? 7 : 12 });
    }
    return next;
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Only offer this on older grids with no hand-authored expansion. */
export function relationColumns(grid: AppNode) {
    const { source, columns } = grid.props ?? {};
    if (!object(source) || source.kind !== 'records' || source.expand != null || !Array.isArray(columns)) return [];
    return columns.flatMap((c) => object(c) && c.format === 'relation' && typeof c.key === 'string' ? [c.key] : []);
}

export function labelledSource(grid: AppNode, tables: AppTable[]) {
    const source = grid.props?.source;
    if (!object(source)) return null;
    const table = tables.find((t) => t.id === source.tableId);
    if (!table?.fields || table.source) return null;
    const fields = dashboardFields(table.fields, tables);
    const { expand } = displayExpansions(fields, relationColumns(grid));
    return expand ? { ...source, expand } : null;
}
