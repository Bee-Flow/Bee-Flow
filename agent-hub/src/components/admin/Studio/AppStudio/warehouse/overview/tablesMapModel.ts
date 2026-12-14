/**
 * The Tables tab of the Data area without React: every table of the app as a card (its name, its
 * kind, its status from the run data, its rows, what one row is and whether its steps hold a draft), the lines between cards (a link
 * between two tables; with the sources and loaded data shown, also what loads and what reads what),
 * where each card sits, and the one "next step" worth doing now.
 *
 * The cards come from the data graph (server: warehouse/modelGraph.mts dataGraph) joined with the
 * model tables' view and the sources' view, for the owner of an app whose warehouse is on; for
 * everyone else from the app's own tables (GET …/data/tables), which carry their relation fields.
 * Where a card sits is worked out by the relationship layout of the table designer
 * (tables/relationOps.ts layoutTables), with long rows wrapped.
 */
import type { SourceView, WarehouseView } from '@/api/studioWarehouse';
import type { DataGraph, ModelTablesView, ModelTableView } from '@/api/studioWarehouseModels';
import type { AppTable } from '../../bi/useAppTables';
import type { TableColumn } from '../../inspector/aiFieldMatching';
import { LAYOUT, layoutTables } from '../../tables/relationOps';
import type { ModelTable } from '../../tables/tablesManagerModel';
import { hasRunWarning } from '../sourcesModel';
import { isLive } from '../warehouseQueries';

export type CardKind = 'source' | 'raw' | 'model' | 'app';
/** How a table is doing, from its runs: `empty` has never been filled, `behind` is older than its freshness goal. */
export type CardStatus = 'fresh' | 'refreshing' | 'waiting' | 'failed' | 'behind' | 'warning' | 'empty';

export interface TableCard {
    id: string;
    name: string;
    kind: CardKind;
    /** Null for a table without runs (an app table). */
    status: CardStatus | null;
    rows: number | null;
    /** What one row is ("customer"), when the table says so. */
    rowPer: string | null;
    /** The source that loads this loaded-data table. */
    sourceId: string | null;
    /** How many columns a model table has. */
    columns?: number;
    fields?: TableColumn[];
    load?: Pick<SourceView, 'kind' | 'strategy' | 'everyMinutes'>;
    screens?: string[];
    linked?: boolean;
    aiLookupEligible?: boolean;
    steps?: number;
    /** A model table whose changed steps are kept as a draft, not published yet (query/recipeDraft.ts). */
    draft?: boolean;
}

/** `links`: a relation field of `from` points at `to`. `loads`: a source fills a table. `reads`: `to` is made from `from`. */
export interface CardLine { from: string; to: string; kind: 'links' | 'reads' | 'loads'; field: string | null }

export interface TablesMap { cards: TableCard[]; lines: CardLine[] }

/** What one row of a model table is: its grain's label, else the names of its grain's fields. Null when it does not say. */
type Grain = { fields?: unknown; label?: unknown } | null | undefined;
function rowPerOf(table: ModelTableView & { grain?: Grain }): string | null {
    const grain: Grain = table.grain ?? table.checkList?.find((c) => c.kind === 'grain');
    if (!grain) return null;
    if (typeof grain.label === 'string' && grain.label.trim()) return grain.label.trim();
    const fields = Array.isArray(grain.fields) ? grain.fields.map(String) : [];
    return fields.length ? fields.map((k) => table.fields.find((f) => f.key === k)?.name || k).join(', ') : null;
}

function modelStatus(table: ModelTableView): CardStatus {
    if (table.held) return 'waiting';
    if (isLive(table.lastRun)) return 'refreshing';
    // A run a check held is not a failure: its rows wait only while `held` says so.
    if (table.lastRun?.status === 'failed' && table.lastRun.errorCode !== 'check_held') return 'failed';
    if (hasRunWarning(table.lastRun)) return 'warning';
    if (table.rows === null && !table.refreshedAt && table.lastRun?.status !== 'done') return 'empty';
    if (table.freshness === 'behind' || table.freshness === 'late') return 'behind';
    return 'fresh';
}

function sourceStatus(source: SourceView): CardStatus {
    // Not confirmed yet, or paused: it loads again only when the owner says so.
    if (source.block) return 'waiting';
    if (isLive(source.lastRun)) return 'refreshing';
    if (source.lastRun?.status === 'failed') return 'failed';
    if (!source.lastRun) return 'empty';
    if (hasRunWarning(source.lastRun)) return 'warning';
    if (source.freshness?.state === 'late') return 'behind';
    return 'fresh';
}

/** The cards and lines of the owner's view: the graph, with the status and rows of the model tables and sources. */
function rawCard(base: TableCard, graph: DataGraph, warehouse?: WarehouseView | null): TableCard {
    const sourceId = graph.edges.find((e) => e.kind === 'loads' && e.to === base.id)?.from ?? null;
    const s = sourceId ? warehouse?.sources.find((x) => x.id === sourceId) : undefined;
    // The warehouse polls during a load. Its count is newer than the graph snapshot.
    const rows = warehouse?.tables.find((x) => x.id === base.id)?.rows ?? base.rows;
    return { ...base, rows, sourceId, status: s ? sourceStatus(s) : null };
}

function graphCard(node: DataGraph['nodes'][number], graph: DataGraph, models?: ModelTablesView | null, warehouse?: WarehouseView | null): TableCard {
    const base: TableCard = { id: node.id, name: node.name, kind: node.kind, status: null, rows: node.rows ?? null, rowPer: null, sourceId: null };
    if (node.kind === 'model') {
        const m = models?.tables.find((x) => x.id === node.id);
        return m ? { ...base, status: modelStatus(m), rows: m.rows, rowPer: rowPerOf(m), columns: m.fields.length, fields: m.fields, steps: m.steps.length } : base;
    }
    if (node.kind === 'source') {
        const s = warehouse?.sources.find((x) => x.id === node.id);
        if (!s) return base;
        const { kind, strategy, everyMinutes } = s;
        const rows = warehouse?.tables.find((table) => table.id === s.target)?.rows ?? base.rows;
        return { ...base, status: sourceStatus(s), rows, load: { kind, strategy, everyMinutes } };
    }
    if (node.kind !== 'raw') return base;
    const raw = models?.rawTables?.find((x) => x.id === node.id);
    return rawCard({ ...base, fields: raw?.fields }, graph, warehouse);
}

export function mapFromGraph(graph: DataGraph, models?: ModelTablesView | null, warehouse?: WarehouseView | null, tables: AppTable[] = []): TablesMap {
    const byId = new Map(tables.map((table) => [table.id, table]));
    const cards = graph.nodes.map((node) => {
        const card = graphCard(node, graph, models, warehouse);
        const app = node.kind === 'app' ? byId.get(node.id) : null;
        const screens = graph.screens.filter((s) => s.tables.includes(node.id)).map((s) => s.name);
        return { ...card, screens, ...(app ? { fields: app.fields, linked: !!app.source, aiLookupEligible: app.aiLookupEligible } : {}) };
    });
    const lines = graph.edges.map((e): CardLine => ({ from: e.from, to: e.to, kind: e.kind, field: e.field ?? null }));
    return { cards, lines };
}

/** The cards with `draft` set on the model tables that have a draft of their steps (`hasDraft` reads where drafts are kept). */
export function withDrafts(map: TablesMap, hasDraft: (tableId: string) => boolean): TablesMap {
    if (!map.cards.some((c) => c.kind === 'model' && hasDraft(c.id))) return map;
    return { ...map, cards: map.cards.map((c) => (c.kind === 'model' && hasDraft(c.id) ? { ...c, draft: true } : c)) };
}

/** The cards and lines of the app's own tables, for a viewer who reads no graph: a relation field is a link. */
export function mapFromAppTables(tables: AppTable[]): TablesMap {
    const ids = new Map<string, string>();
    for (const t of tables) { ids.set(t.id, t.id); ids.set(t.key, t.id); }
    const cards = tables.map((t): TableCard => ({
        id: t.id, name: t.name || t.key, kind: t.layer === 'raw' ? 'raw' : 'app', status: null,
        rows: typeof t.rowCount === 'number' ? t.rowCount : null, rowPer: null, sourceId: null,
        fields: t.fields, linked: !!t.source, aiLookupEligible: t.aiLookupEligible,
    }));
    const lines: CardLine[] = [];
    const seen = new Set<string>();
    for (const t of tables) {
        for (const f of (Array.isArray(t.fields) ? t.fields : []) as Array<{ key: string; type: string; relation?: { table?: string } }>) {
            const to = f.type === 'relation' ? ids.get(f.relation?.table ?? '') : undefined;
            const pair = [t.id, to].sort().join('|');
            if (!to || to === t.id || seen.has(pair)) continue;
            seen.add(pair);
            lines.push({ from: t.id, to, kind: 'links', field: f.key });
        }
    }
    return { cards, lines };
}

/** What shows: without `flow` the sources and loaded data are folded away, and only links are drawn. */
export function visibleMap(map: TablesMap, flow: boolean): TablesMap {
    const cards = flow ? map.cards : map.cards.filter((c) => c.kind === 'model' || c.kind === 'app');
    const shown = new Set(cards.map((c) => c.id));
    const lines = map.lines.filter((l) => shown.has(l.from) && shown.has(l.to) && (flow || l.kind === 'links'));
    return { cards, lines };
}

/** At most this many cards side by side; a longer row wraps. */
const PER_ROW = 4;
export const READABLE_SCALE = 0.82;
const GAP_X = 64;
const GAP_Y = 80;
const PAD = 32;
export const CARD = { width: LAYOUT.NODE_W + 20, height: 172 };

export interface Placed { x: number; y: number }

/** In lineage view, a foreign key connects tables. Only a read or a load determines their depth. */
function levels(map: TablesMap, flow: boolean, perRow: number) {
    const parents = new Map<string, string[]>(map.cards.map((c) => [c.id, []]));
    for (const l of map.lines) {
        if (flow && l.kind === 'links') continue;
        // The table holding a link sits below the one it points at; a table sits below what fills it.
        const [child, parent] = l.kind === 'links' ? [l.from, l.to] : [l.to, l.from];
        parents.get(child)?.push(parent);
    }
    const pseudo: ModelTable[] = map.cards.map((c) => ({ id: c.id, key: c.id, fields: (parents.get(c.id) ?? []).map((p, i) => ({ id: `${c.id}_${i}`, key: `${c.id}_${i}`, type: 'relation', relation: { table: p } })) }));
    const raw = layoutTables(pseudo);
    const byDepth = new Map<number, string[]>();
    for (const c of map.cards) {
        const p = raw[c.id] ?? { x: 0, y: 0 };
        byDepth.set(p.y, [...(byDepth.get(p.y) ?? []), c.id]);
    }
    const levels: string[][] = [];
    // Keep an unrelated table out of the path between a parent and its children when wrapping.
    const connected = new Set(map.lines.flatMap((line) => [line.from, line.to]));
    const separate: string[] = [];
    const append = (ids: string[]) => {
        for (let i = 0; i < ids.length; i += perRow) levels.push(ids.slice(i, i + perRow));
    };
    for (const y of [...byDepth.keys()].sort((a, b) => a - b)) {
        const ids = (byDepth.get(y) ?? []).sort((a, b) => (raw[a]?.x ?? 0) - (raw[b]?.x ?? 0));
        if (flow) levels.push(ids);
        else {
            append(ids.filter((id) => connected.has(id)));
            separate.push(...ids.filter((id) => !connected.has(id)));
        }
    }
    append(separate);
    return { rows: levels, parents };
}

/** Place siblings in the same order as their inputs to avoid crossed relationship lines.
 * The stable sort preserves catalogue order when the inputs coincide or form a cycle. */
function byInputs(ids: string[], parents: Map<string, string[]>, at: Record<string, Placed>, axis: keyof Placed) {
    const center = (id: string) => {
        const inputs = (parents.get(id) ?? []).filter((p) => at[p]);
        return inputs.reduce((sum, p) => sum + at[p][axis], 0) / (inputs.length || 1);
    };
    return [...ids].sort((a, b) => center(a) - center(b));
}

/** Lay out each source → loaded data → model chain left to right with its inputs on the same row. */
function placeFlow(columns: string[][], parents: Map<string, string[]>) {
    const at: Record<string, Placed> = {};
    const tallest = Math.max(1, ...columns.map((col) => col.length));
    const gap = 62;
    const height = 2 * PAD + tallest * CARD.height + (tallest - 1) * gap;
    const width = 2 * PAD + columns.length * CARD.width + (columns.length - 1) * GAP_X;
    columns.forEach((column, i) => {
        const top = PAD + (tallest - column.length) * (CARD.height + gap) / 2;
        byInputs(column, parents, at, 'y').forEach((id, row) => {
            at[id] = { x: PAD + i * (CARD.width + GAP_X), y: top + row * (CARD.height + gap) };
        });
    });
    return { at, width, height };
}

// Keep lanes stable in lineage view. Wrap relationship cards at a readable scale before adding a scrollbar.
export function placeCards(map: TablesMap, available = Infinity) {
    const flow = map.lines.some((l) => l.kind !== 'links');
    const perRow = Math.max(1, Math.min(PER_ROW, Math.floor(available / ((CARD.width + 40) * READABLE_SCALE))));
    const { rows, parents } = levels(map, flow, perRow);
    if (flow) return placeFlow(rows, parents);
    const widest = Math.max(1, ...rows.map((r) => r.length));
    const compact = rows.length > 2 || widest * (CARD.width + GAP_X) * READABLE_SCALE > available;
    const pad = compact ? 20 : PAD;
    const xStep = CARD.width + (compact ? 40 : GAP_X);
    const yGap = compact ? 48 : GAP_Y;
    const width = widest * xStep;
    const at: Record<string, Placed> = {};
    rows.forEach((ids, r) => {
        const left = pad + (widest - ids.length) * xStep / 2;
        byInputs(ids, parents, at, 'x').forEach((id, i) => { at[id] = { x: left + i * xStep, y: pad + r * (CARD.height + yGap) }; });
    });
    return { at, width, height: pad * 2 + rows.length * CARD.height + Math.max(0, rows.length - 1) * yGap };
}

/** Where a line from the middle of card `a` towards the middle of card `b` leaves `a`'s edge. */
export function edgePoint(a: Placed, b: Placed): Placed {
    const ax = a.x + CARD.width / 2;
    const ay = a.y + CARD.height / 2;
    const dx = b.x + CARD.width / 2 - ax;
    const dy = b.y + CARD.height / 2 - ay;
    if (!dx && !dy) return { x: ax, y: ay };
    const s = Math.min(dx ? (CARD.width / 2) / Math.abs(dx) : Infinity, dy ? (CARD.height / 2) / Math.abs(dy) : Infinity);
    return { x: ax + dx * s, y: ay + dy * s };
}

export type NextStep =
    | { kind: 'waiting' | 'failed' | 'link' | 'make_model'; card: TableCard }
    | { kind: 'model_from_raw'; card: TableCard };

/** A model table with this many columns or more, no links and no grain looks flat. */
const FLAT_COLUMNS = 6;

/**
 * The one most useful thing to do now, or null: rows waiting for a decision, a table that failed,
 * loaded data no model table is made from, a wide table that looks like one flat export ("Make this
 * a model"), then two or more tables with no link between them.
 */
export function nextStepOf(map: TablesMap): NextStep | null {
    const waiting = map.cards.find((c) => c.status === 'waiting');
    if (waiting) return { kind: 'waiting', card: waiting };
    const failed = map.cards.find((c) => c.status === 'failed');
    if (failed) return { kind: 'failed', card: failed };
    const unused = map.cards.find((c) => c.kind === 'raw' && !map.lines.some((l) => l.kind === 'reads' && l.from === c.id));
    if (unused) return { kind: 'model_from_raw', card: unused };
    // A wide model table that says nothing about its rows and links to nothing looks like one flat export.
    const flat = map.cards.find((c) => c.kind === 'model' && (c.columns ?? 0) >= FLAT_COLUMNS && !c.rowPer && !map.lines.some((l) => l.kind === 'links' && (l.from === c.id || l.to === c.id)));
    if (flat) return { kind: 'make_model', card: flat };
    const tables = map.cards.filter((c) => c.kind === 'model' || c.kind === 'app');
    if (tables.length >= 2 && !map.lines.some((l) => l.kind === 'links')) return { kind: 'link', card: tables[0] };
    return null;
}
