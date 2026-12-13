import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { effectiveMeasures } from '../resolveBinding';
import type { DataBinding } from '../resolveBinding.types';
import { byAlias, clauseForBy, drillContext, drillDepth, drillLevels, type ContextClause, type DrillLevel, type ReportFilter } from '../reportClauses';
import { drillStepsOf } from '../reportOwners';
import type { RowsRead } from '../reportReads';
import { useRuntime } from '../RuntimeContext';
import { openScreenWithFilters } from '../reportNavigation';
import { useUiStore, type UiStore } from '../uiState';
import DrillBreadcrumb from './DrillBreadcrumb';
import RowsBehindPanel, { humanize } from './RowsBehindPanel';
import VisualMenu, { type VisualMenuItem } from './VisualMenu';

/**
 * What a chart of a report adds to itself: the menu of a clicked bar (filter the other visuals,
 * show the rows behind the number, drill down, open the linked screen), the way back up a drill,
 * and the panel with the rows. A chart that does not read measures, or is not live, gets nothing.
 */

type Obj = Record<string, unknown>;
type Say = (key: string, fallback: string, values?: Record<string, unknown>) => string;
type Columns = Readonly<Record<string, { name?: string }>> | undefined;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** A bar the person clicked: its row, the series, and where to put the menu. */
export interface ChartPoint { row: Obj; seriesKey: string | null; x: number; y: number }

/** The measure key a column of the answer stands for, when that column is a plain measure (no variant, no share). */
export function plainMeasureOf(measures: unknown, column: string | null): string | null {
    const list = Array.isArray(measures) ? measures : [];
    const entries = list.map((e) => (typeof e === 'string' ? { key: e, column: e, plain: true } : isObj(e) && typeof e.measure === 'string'
        ? { key: e.measure, column: typeof e.as === 'string' ? e.as : null, plain: e.variant === undefined && e.share === undefined && e.ignore === undefined }
        : null)).filter((e): e is { key: string; column: string | null; plain: boolean } => e !== null);
    const hit = column ? entries.find((e) => e.column === column) : entries.length === 1 ? entries[0] : undefined;
    return hit && hit.plain ? hit.key : null;
}

/** The wording of a split for a person: the name the answer gives its column (the field's own name), else a date's level, else the last field of a path. */
function byName(entry: unknown, level: (l: string) => string, columns?: Columns): string {
    if (!isObj(entry)) return '';
    const named = columns?.[byAlias(entry)]?.name;
    if (named) return named;
    if (typeof entry.date === 'string') return level(String(entry.level));
    const path = typeof entry.path === 'string' ? entry.path : typeof entry.field === 'string' ? entry.field : '';
    return humanize(path.split('.').pop() ?? path);
}

/** Everything the menu of a chart reads: the chart, the screen and the words. */
interface Ctx {
    ui: UiStore;
    nodeId: string;
    screenId: string;
    by: unknown[];
    effective: Obj | null;
    levels: DrillLevel[];
    steps: readonly unknown[];
    depth: number;
    skip: string[];
    drillTarget: string;
    columns: Columns;
    navigate: ((screenId: string, params?: unknown) => void) | null | undefined;
    label: (v: unknown) => string;
    levelWord: (l: string) => string;
    say: Say;
}

const filterKeyOf = (ctx: Ctx) => `xf:${ctx.nodeId}`;
const valueOf = (ctx: Ctx, row: Obj) => [
    ...ctx.steps.slice(0, ctx.depth).map((value) => ctx.label(value)),
    ctx.by.map((b) => ctx.label(row[byAlias(b)])).join(', '),
].join(' › ');
const nameOf = (ctx: Ctx) => ctx.by.map((b) => byName(b, ctx.levelWord, ctx.columns)).filter(Boolean).join(', ');
function clausesOf(ctx: Ctx, row: Obj) {
    const point = ctx.by.map((b) => clauseForBy(b, row[byAlias(b)], byName(b, ctx.levelWord, ctx.columns)))
        .filter((c): c is ContextClause => c !== null);
    return point.length ? [...drillContext(ctx.levels, ctx.steps), ...point] : [];
}

function samePoint(filter: ReportFilter | undefined, point: ContextClause[]) {
    if (!filter || filter.context.length !== point.length) return false;
    return point.every(({ path, date, level, op, value }, i) => {
        const c = filter.context[i];
        return c.path === path && c.date === date && c.level === level && c.op === op && c.value === value;
    });
}

/** A click on a bar as a filter of the screen: the other visuals follow it, this one keeps all its bars. */
function filterOthers(ctx: Ctx, row: Obj): void {
    const context = clausesOf(ctx, row);
    if (!context.length) return;
    ctx.ui.setReportFilter(ctx.screenId, { key: filterKeyOf(ctx), name: nameOf(ctx) || ctx.nodeId, source: ctx.nodeId, ...(ctx.skip.length ? { skip: ctx.skip } : {}), value: valueOf(ctx, row), context });
}

/** The read of the rows one number counted: the visual's own query, narrowed to the bar. */
function rowsReadOf(ctx: Ctx, row: Obj, measure: string): RowsRead {
    const q = ctx.effective ?? {};
    return {
        kind: 'measureRows', measure,
        ...(ctx.by.length ? { by: ctx.by, at: Object.fromEntries(ctx.by.map((b) => [byAlias(b), row[byAlias(b)]])) } : {}),
        ...(q.filters ? { filters: q.filters } : {}),
        ...(Array.isArray(q.context) ? { context: q.context as ContextClause[] } : {}),
        ...(q.range !== undefined ? { range: q.range } : {}),
    };
}

/** Open another screen that starts from this screen's filters and the bar that was clicked. */
function openTarget(ctx: Ctx, row: Obj): void {
    const clicked = clausesOf(ctx, row);
    const extra: ReportFilter | null = clicked.length ? { key: `dt:${ctx.nodeId}`, name: nameOf(ctx), source: `dt:${ctx.nodeId}`, value: valueOf(ctx, row), context: clicked } : null;
    openScreenWithFilters({ ui: ctx.ui, from: ctx.screenId, target: ctx.drillTarget, navigate: ctx.navigate, leave: filterKeyOf(ctx), extra });
}

function nextLevelWord(ctx: Ctx): string {
    const next = ctx.levels[ctx.depth + 1];
    return byName(next.date ? { date: next.date, level: next.level } : { path: next.path }, ctx.levelWord).toLowerCase();
}

/** What a click on this bar offers. */
function menuItemsOf(ctx: Ctx, p: ChartPoint, showRows: (read: RowsRead, title: string) => void): VisualMenuItem[] {
    const items: VisualMenuItem[] = [];
    const held = ctx.ui.getUiSnapshot().filters[ctx.screenId]?.[filterKeyOf(ctx)];
    const here = ctx.by.length ? ctx.label(p.row[byAlias(ctx.by[0])]) : '';
    const stands = samePoint(held, clausesOf(ctx, p.row));
    if (ctx.by.length && ctx.screenId) {
        items.push(stands
            ? { id: 'unfilter', label: ctx.say('studio_reports.menu.stop_filtering', 'Stop filtering the other visuals'), run: () => ctx.ui.clearReportFilter(ctx.screenId, filterKeyOf(ctx)) }
            : { id: 'filter', label: ctx.say('studio_reports.menu.filter_others', 'Filter the other visuals by {name}', { name: here }), run: () => filterOthers(ctx, p.row) });
    }
    const measure = plainMeasureOf(ctx.effective?.measures, p.seriesKey);
    if (measure) items.push({ id: 'rows', label: ctx.say('studio_reports.menu.show_rows', 'Show the rows behind this number'), run: () => showRows(rowsReadOf(ctx, p.row, measure), here) });
    if (ctx.levels.length && ctx.depth < ctx.levels.length - 1 && ctx.by.length) {
        items.push({ id: 'drill', label: ctx.say('studio_reports.menu.drill_down', 'Drill down to {level}', { level: nextLevelWord(ctx) }), run: () => ctx.ui.setDrill(ctx.nodeId, [...ctx.steps, p.row[byAlias(ctx.by[0])]], ctx.screenId) });
    }
    if (ctx.drillTarget && ctx.navigate) items.push({ id: 'open', label: ctx.say('studio_reports.menu.open_target', 'Open the linked screen with these filters'), run: () => openTarget(ctx, p.row) });
    return items;
}

interface Args {
    node: { id: string; props?: object | null };
    source: unknown;
    /** How the chart writes a category (period keys in the person's language). */
    label: (v: unknown) => string;
    /** What the answer says about its columns (the names of the splits). */
    columns?: Columns;
}

/** The chart's side of the screen: its split, its drill and its words, as the menu reads them. */
function chartCtx({ ui, node, effective, steps, screenId, navigate, label, columns, t }: {
    ui: UiStore; node: Args['node']; effective: Obj | null; steps: readonly unknown[]; screenId: string; navigate: Ctx['navigate']; label: Ctx['label']; columns: Columns; t: Say;
}): Ctx {
    const props = (node.props ?? {}) as Obj;
    const levels = drillLevels(props.drill);
    const interactions = Array.isArray(props.interactions) ? props.interactions as Obj[] : [];
    return {
        ui, nodeId: node.id, screenId, by: Array.isArray(effective?.by) ? effective.by as unknown[] : [], effective, levels, steps, depth: drillDepth(levels, steps),
        skip: interactions.filter((i) => i?.mode === 'none' && typeof i.target === 'string').map((i) => String(i.target)),
        drillTarget: typeof props.drillTarget === 'string' ? props.drillTarget : '', columns, navigate, label,
        levelWord: (l) => t(`studio_reports.level.${l}`, l), say: t,
    };
}

/** The line above the chart: the way down a drill, and the filter a click on this chart put on the others. */
function ChartHeader({ ctx }: { ctx: Ctx }) {
    const held = ctx.screenId ? ctx.ui.getUiSnapshot().filters[ctx.screenId]?.[filterKeyOf(ctx)] : undefined;
    return (
        <DrillBreadcrumb
            crumbs={ctx.steps.slice(0, ctx.depth).map((v) => ({ label: ctx.label(v) }))}
            onBack={(d) => ctx.ui.setDrill(ctx.nodeId, ctx.steps.slice(0, d), ctx.screenId)}
            filter={held ? { name: held.name, value: String(held.value ?? '') } : null}
            onClearFilter={() => ctx.ui.clearReportFilter(ctx.screenId, filterKeyOf(ctx))}
        />
    );
}

/** The menu of the clicked bar and the panel with the rows behind its number. */
function ChartOverlay({ ctx, point, onClose }: { ctx: Ctx; point: ChartPoint | null; onClose: () => void }) {
    const [rows, setRows] = useState<{ read: RowsRead; title: string } | null>(null);
    const title = point && ctx.by.length ? ctx.label(point.row[byAlias(ctx.by[0])]) : '';
    return (
        <>
            {point ? <VisualMenu title={title} items={menuItemsOf(ctx, point, (read, label) => setRows({ read, title: label }))} x={point.x} y={point.y} onClose={onClose} /> : null}
            <RowsBehindPanel read={rows?.read ?? null} title={rows?.title ?? ''} onClose={() => setRows(null)} />
        </>
    );
}

export default function useChartReport({ node, source, label, columns }: Args) {
    const { t } = useTranslation();
    const { scope, mode, navigate } = useRuntime();
    const binding = isObj(source) && source.kind === 'measures' ? (source as Partial<DataBinding> as DataBinding) : null;
    const active = mode === 'run' && binding !== null;
    const [point, setPoint] = useState<ChartPoint | null>(null);
    const onPoint = (row: unknown, seriesKey?: string | null, x = 12, y = 36) => {
        if (isObj(row)) setPoint({ row, seriesKey: seriesKey ?? null, x, y });
    };
    const screenId = isObj(scope?.screen) && typeof scope.screen.id === 'string' ? scope.screen.id : '';
    const ctx = chartCtx({ ui: useUiStore(), node, effective: active ? effectiveMeasures(binding, scope) as Obj | null : null, steps: drillStepsOf(scope, node.id), screenId, navigate, label, columns, t });
    return {
        active, onPoint,
        header: active ? <ChartHeader ctx={ctx} /> : null,
        overlay: active ? <ChartOverlay ctx={ctx} point={point} onClose={() => setPoint(null)} /> : null,
    };
}
