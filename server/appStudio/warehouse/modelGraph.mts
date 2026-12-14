/**
 * The data of an app as a graph, and what a change to it breaks downstream: the Map view's list
 * (sources, raw tables, model tables, app tables, and what reads what), and the impact list the panel
 * shows before a column or a table goes or is renamed. Pure: the route hands in the data model and
 * the app definition.
 *
 *   dataGraph(model, def, counts?)         nodes (one per source and table; a table with its rows when
 *                                          `counts` is given), edges (a source loads a raw table; a
 *                                          recipe reads a table; a relation field links its table to
 *                                          the one it points at), and the screens that show each table
 *   impactOf(model, def, change)           every model table whose recipe or checks no longer work
 *                                          after the change (its refresh fails, its rows stay as they
 *                                          were), the model tables that follow those, and the screens,
 *                                          measures and relations that read what goes (a field: the
 *                                          measures that add it up, count it, filter or date by it)
 *
 * A change is { tableId, field?, to? }: without `field` the whole table goes; with `to` the field is
 * renamed to it, otherwise it goes. No row is read.
 */

import { isModelTable, isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { pathsRead } from '../../core/dataEngine/measures/measureAccess.mts';
import { isCalc, measuresOf } from '../../core/dataEngine/measures/measureCalc.mts';
import { planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { fieldRefsOf, screensOfRefs } from '../goLive/fieldRefs.mts';
import { readersOf as otherReadersOf } from './dataModelView.mts';
import { checksErrors } from './modelChecks.mts';
import { directReadersOf } from './modelCopies.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);
const nameOf = (t: Obj): string => str(t.name, str(t.key));

export type GraphNode = { id: string; key: string; name: string; kind: 'source' | 'raw' | 'model' | 'app'; rows?: number | null };
/** `links`: a relation field of `from` (its key in `field`) points at a row of `to`. */
export type GraphEdge = { from: string; to: string; kind: 'loads' | 'reads' | 'links'; field?: string };
export type DataGraph = { nodes: GraphNode[]; edges: GraphEdge[]; screens: Array<{ id: string; name: string; tables: string[] }> };

function screenNames(def: unknown): Map<string, string> {
    const screens = isObject(def) && Array.isArray(def.screens) ? def.screens.filter(isObject) : [];
    return new Map(screens.map((s) => [str(s.id), str(s.name, str(s.title, str(s.id)))]));
}

/** The tables a screen shows (by table id), from every field reference on it. */
function screenTables(def: unknown, model: unknown): Map<string, Set<string>> {
    const byRef = new Map<string, string>();
    for (const t of tablesOf(model)) { byRef.set(str(t.id), str(t.id)); byRef.set(str(t.key), str(t.id)); }
    const out = new Map<string, Set<string>>();
    for (const r of fieldRefsOf(def, model)) {
        const id = byRef.get(r.table);
        if (!id) continue;
        for (const screen of screensOfRefs(def, [r])) {
            const set = out.get(screen) ?? new Set<string>();
            set.add(id);
            out.set(screen, set);
        }
    }
    return out;
}

/** The links of a table: one edge per relation field that points at another table of the model (the many side of a pair is left out). */
function linkEdges(t: Obj, tables: Obj[]): GraphEdge[] {
    const out: GraphEdge[] = [];
    for (const f of Array.isArray(t.fields) ? t.fields.filter(isObject) : []) {
        if (f.type !== 'relation' || !isObject(f.relation) || f.relation.many === true) continue;
        const ref = str(f.relation.table);
        const to = tables.find((x) => x.id === ref || x.key === ref);
        if (to && to.id !== t.id) out.push({ from: str(t.id), to: str(to.id), kind: 'links', field: str(f.key) });
    }
    return out;
}

/** The Tables view's graph (see the header). */
export function dataGraph(model: unknown, def: unknown, counts?: Record<string, number>): DataGraph {
    const tables = tablesOf(model);
    const rowsOf = (key: string): { rows?: number | null } => (counts ? { rows: Object.hasOwn(counts, key) ? counts[key] : null } : {});
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    for (const s of loadSources(model)) {
        const src = s as Obj;
        nodes.push({ id: str(src.id), key: str(src.key, str(src.id)), name: str(src.name, str(src.id)), kind: 'source' });
        const target = isObject(src.load) ? src.load.target : null;
        if (typeof target === 'string') edges.push({ from: str(src.id), to: target, kind: 'loads' });
    }
    for (const t of tables) {
        nodes.push({ id: str(t.id), key: str(t.key), name: nameOf(t), kind: isRawTable(t) ? 'raw' : isModelTable(t) ? 'model' : 'app', ...rowsOf(str(t.key)) });
        if (isModelTable(t)) for (const input of planRecipe(model, t).shape?.inputs ?? []) edges.push({ from: input, to: str(t.id), kind: 'reads' });
        edges.push(...linkEdges(t, tables));
    }
    const names = screenNames(def);
    const screens = [...screenTables(def, model)].map(([id, set]) => ({ id, name: names.get(id) ?? id, tables: [...set].sort() }))
        .sort((a, b) => a.name.localeCompare(b.name));
    return { nodes, edges, screens };
}

export type ImpactChange = { tableId: string; field?: string | null; to?: string | null };
export type ImpactItem =
    | { kind: 'model_table'; tableId: string; name: string; why: 'breaks' | 'follows'; detail?: string }
    | { kind: 'screen'; screenId: string; name: string }
    | { kind: 'measure'; key: string; name: string }
    | { kind: 'reader'; text: string };

/** The data model as it would be after the change (the field renamed or gone, or the table gone). */
function changedModel(model: unknown, change: ImpactChange): Obj {
    const m = isObject(model) ? model : {};
    const tables = tablesOf(m).flatMap((t) => {
        if (t.id !== change.tableId) return [t];
        if (!change.field) return [];
        const fields = (Array.isArray(t.fields) ? t.fields.filter(isObject) : [])
            .flatMap((f) => (f.key !== change.field ? [f] : change.to ? [{ ...f, key: change.to }] : []));
        return [{ ...t, fields }];
    });
    return { ...m, tables };
}

/** The screens that read the changed table or field (named as the app names them). */
function screensHit(model: unknown, def: unknown, change: ImpactChange): ImpactItem[] {
    const t = tablesOf(model).find((x) => x.id === change.tableId);
    if (!t) return [];
    const refs = fieldRefsOf(def, model).filter((r) => (r.table === t.key || r.table === t.id) && (!change.field || r.field === change.field));
    const names = screenNames(def);
    return screensOfRefs(def, refs).map((id) => ({ kind: 'screen' as const, screenId: id, name: names.get(id) ?? id }));
}

/** The measures of the changed table that read the changed field: what they add up or count, a condition, their date. */
function measuresHit(model: unknown, change: ImpactChange): ImpactItem[] {
    const table = tablesOf(model).find((x) => x.id === change.tableId);
    const field = change.field;
    if (!table || !field) return [];
    const isTable = (ref: unknown): boolean => ref === table.id || ref === table.key;
    return measuresOf(model)
        .filter((m) => !isCalc(m) && isTable(m.table) && pathsRead(m).some((p) => p.split('.')[0] === field))
        .map((m) => ({ kind: 'measure' as const, key: str(m.key), name: str(m.name, str(m.key)) }));
}

/** What the change breaks downstream (see the header), in order: model tables, then screens, measures and other readers. */
export function impactOf(model: unknown, def: unknown, change: ImpactChange): ImpactItem[] {
    const after = changedModel(model, change);
    const out: ImpactItem[] = [];
    const seen = new Set<string>([change.tableId]);
    const queue: Array<{ id: string; broken: boolean }> = [{ id: change.tableId, broken: true }];
    while (queue.length) {
        const { id, broken } = queue.shift() as { id: string; broken: boolean };
        for (const reader of directReadersOf(model, id)) {
            const rid = str(reader.id);
            if (seen.has(rid)) continue;
            seen.add(rid);
            const now = tablesOf(after).find((x) => x.id === rid) ?? reader;
            const errors = broken ? [...planRecipe(after, now).errors, ...checksErrors(after, now, nameOf(reader))] : [];
            const breaks = errors.length > 0;
            // A reader the change does not touch keeps working, and so does everything after it.
            if (broken && !breaks) continue;
            out.push({ kind: 'model_table', tableId: rid, name: nameOf(reader), why: breaks ? 'breaks' : 'follows', ...(breaks ? { detail: errors[0] } : {}) });
            queue.push({ id: rid, broken: false });
        }
    }
    const relationChecks = tablesOf(model).filter((t) => isModelTable(t) && !seen.has(str(t.id)) && checksErrors(after, tablesOf(after).find((x) => x.id === t.id) ?? t, nameOf(t)).length > 0);
    for (const t of relationChecks) out.push({ kind: 'model_table', tableId: str(t.id), name: nameOf(t), why: 'breaks', detail: checksErrors(after, tablesOf(after).find((x) => x.id === t.id) ?? t, nameOf(t))[0] });
    out.push(...screensHit(model, def, change), ...measuresHit(model, change));
    if (!change.field) out.push(...otherReadersOf(model, change.tableId).map((text) => ({ kind: 'reader' as const, text })));
    return out;
}
