/**
 * The scan advice of the check before publication: a read the draft adds (a filter or sort field of
 * a list, a filter of a record step, a link it filters through) on a table that holds more than
 * STUDIO_APP_GOLIVE_SCAN_ROWS rows (100000; 0: never), where no index covers that field. The read
 * then scans the whole table on every view. Advice only: the line needs nothing and never blocks.
 *
 * The rows are the counts the app keeps per table (studio_app_table_stats); no query plan is asked.
 */

import { createRequire } from 'node:module';
import { actionsOf, fieldOf, indexTables, isObject, listOf, tableKeyOf, textOf, walkNodes, walkSteps } from './defWalk.mts';
import type { ModelTable, Obj } from './defWalk.mts';
import type { GateLine } from './judge.mts';
import { say } from './say.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

/** STUDIO_APP_GOLIVE_SCAN_ROWS: the table size above which a read without an index is named (0: never). */
export function scanRowLimit(): number {
    return envInt('STUDIO_APP_GOLIVE_SCAN_ROWS', 100000, { min: 0 });
}

const BINDING_KINDS = new Set(['records', 'record', 'aggregate']);

/**
 * The keys a read by `field` of a table uses: the field itself, or for a path through a link
 * (`customer.segment`) the join key on this table (`customer`, the link's own column) and the
 * field of the linked table it filters by.
 */
function keysOfPath(tableId: string, field: string, tables: ReturnType<typeof indexTables> | null): string[] {
    const dot = field.indexOf('.');
    if (dot < 0 || !tables) return [`${tableId}|${field}`];
    const link = field.slice(0, dot);
    const table = tables.byRef.get(tableId);
    const rel = table ? fieldOf(table, link) : null;
    const relation = rel && isObject(rel.relation) ? rel.relation : null;
    const target = relation && typeof relation.table === 'string' ? tables.byRef.get(relation.table) : null;
    return [`${tableId}|${link}`, ...(target ? [`${textOf(target.id) || tableKeyOf(target)}|${field.slice(dot + 1)}`] : [])];
}

/** `tableId|field` of every filter or sort key the definition reads by, and the join keys of a link it filters or groups through (with the model). */
export function readKeysOf(def: unknown, model: unknown = null): Set<string> {
    const out = new Set<string>();
    const tables = model ? indexTables(model) : null;
    const add = (tableId: unknown, entries: unknown): void => {
        for (const e of listOf(entries)) {
            if (!isObject(e) || !textOf(e.field) || typeof tableId !== 'string') continue;
            for (const k of keysOfPath(tableId, textOf(e.field), tables)) out.add(k);
        }
    };
    walkNodes(def, ({ node }) => {
        const props = isObject(node.props) ? node.props : {};
        for (const value of Object.values(props)) {
            if (!isObject(value) || !BINDING_KINDS.has(String(value.kind))) continue;
            for (const key of ['filter', 'sort', 'orderBy']) add(value.tableId, value[key]);
            // A group by a field of the linked table joins through the link (its join key).
            add(value.tableId, listOf(value.groupBy).filter((g) => isObject(g) && textOf(g.relatedField)));
        }
    });
    for (const [, action] of actionsOf(def)) walkSteps(action, (step) => add(step.tableId, step.filter));
    return out;
}

/** Whether an index of the table starts with the field (its own flag, a unique rule, or a declared index). */
export function indexed(table: ModelTable, field: Obj): boolean {
    // The id and created_at lead an index every table has (core/dataEngine/dataModel/ddl.js).
    if (['id', 'created_at'].includes(textOf(field.key)) || field.indexed === true || field.unique === true) return true;
    const refs = new Set([textOf(field.id), textOf(field.key)].filter(Boolean));
    return listOf(table.indexes).some((ix) => isObject(ix) && refs.has(textOf(listOf(ix.fields)[0])));
}

const rowsText = (n: number): string => n.toLocaleString('en-US');

/** The advice lines of a publication: see the header. `rows` is the row count per table key. */
export function scanLines(publishedDef: unknown, def: unknown, model: unknown, rows: Record<string, number>, limit = scanRowLimit()): GateLine[] {
    if (limit <= 0) return [];
    const before = readKeysOf(publishedDef, model);
    const tables = indexTables(model);
    const out: GateLine[] = [];
    for (const key of readKeysOf(def, model)) {
        if (before.has(key)) continue;
        const [tableId, ref] = key.split('|');
        const table = tables.byRef.get(tableId);
        const field = table ? fieldOf(table, ref) : null;
        if (!table || !field) continue;
        const n = Number(rows[tableKeyOf(table)]) || 0;
        if (n <= limit || indexed(table, field)) continue;
        const subject = `${tableKeyOf(table)}.${textOf(field.key) || ref}`;
        const words = say('studio_golive.scan_warning', {
            field: textOf(field.name) || textOf(field.key) || ref, table: textOf(table.name) || tableKeyOf(table), rows: rowsText(n),
        });
        out.push({ key: `scan_warning:${subject}`, code: 'scan_warning', need: 'info', subject, text: words.text, msg: words.msg });
    }
    return out;
}

// ── Recipes and measures ────────────────────────────────────────────────────

type Named = { key: string; name: string; reads: string[]; changed: boolean };

const json = (v: unknown): string => JSON.stringify(v ?? null);

/** The model tables with a recipe and the measures of `model`, each with the table keys it reads, and whether it differs from `published`. */
function dataParts(published: unknown, model: unknown): { recipes: Named[]; measures: Named[] } {
    const { planRecipe } = nodeRequire('../../core/dataEngine/queryCompilerRecipe.mts') as typeof import('../../core/dataEngine/queryCompilerRecipe.mts');
    const { measuresOf } = nodeRequire('../../core/dataEngine/measures/measureCalc.mts') as typeof import('../../core/dataEngine/measures/measureCalc.mts');
    const tables = indexTables(model);
    const keyOf = (ref: unknown): string | null => { const t = tables.byRef.get(textOf(ref)); return t ? tableKeyOf(t) : null; };
    const was = (list: unknown[], by: 'id' | 'key', v: unknown): Obj | undefined => list.filter(isObject).find((x) => x[by] === v);
    const oldTables = isObject(published) && Array.isArray(published.tables) ? published.tables : [];
    const modelTables = isObject(model) && Array.isArray(model.tables) ? model.tables : [];
    const recipes = modelTables.filter(isObject)
        .filter((t) => t.layer === 'model' && isObject(t.recipe))
        .map((t) => {
            const inputs = planRecipe(model, t).shape?.inputs ?? [];
            const before = was(oldTables, 'id', t.id);
            return { key: tableKeyOf(t as ModelTable), name: textOf(t.name) || tableKeyOf(t as ModelTable), reads: inputs.map(keyOf).filter((k): k is string => !!k), changed: json(before?.recipe) !== json(t.recipe) };
        });
    const oldMeasures = isObject(published) && Array.isArray(published.measures) ? published.measures : [];
    const measures = measuresOf(model).filter((m) => typeof m['key'] === 'string').map((m) => {
        const id = String(m['key']);
        const table = typeof m.table === 'string' ? keyOf(m.table) : null;
        return { key: id, name: textOf(m.name) || id, reads: table ? [table] : [], changed: json(was(oldMeasures, 'key', id)) !== json(m) };
    });
    return { recipes, measures };
}

const TARGET_FIELD = { recipe: 'table', measure: 'measure', load: 'source' } as const;

/** Whether a test of `kind` is about the recipe, measure or source `name`. */
export function testedData(tests: ReadonlyArray<{ kind: string; target: Obj }>, kind: keyof typeof TARGET_FIELD, name: string): boolean {
    return tests.some((t) => t.kind === kind && textOf(t.target[TARGET_FIELD[kind]]) === name);
}

export type DataCoverageRow = { kind: 'recipe' | 'measure'; key: string; name: string; changed: boolean; tested: boolean };

/** Per recipe and measure of the model: whether this publication changes it and whether a test is about it. */
export function dataCoverageRows(publishedModel: unknown, model: unknown, tests: ReadonlyArray<{ kind: string; target: Obj }>): DataCoverageRow[] {
    const { recipes, measures } = dataParts(publishedModel, model);
    return [
        ...recipes.map((p) => ({ kind: 'recipe' as const, key: p.key, name: p.name, changed: p.changed, tested: testedData(tests, 'recipe', p.key) })),
        ...measures.map((p) => ({ kind: 'measure' as const, key: p.key, name: p.name, changed: p.changed, tested: testedData(tests, 'measure', p.key) })),
    ];
}

/** The recipes, measures and sources this publication changes, by key (a source by id): the tests about them run in the fast round. */
export function changedDataTargets(publishedModel: unknown, model: unknown): { recipe: Set<string>; measure: Set<string>; load: Set<string> } {
    const { recipes, measures } = dataParts(publishedModel, model);
    const sources = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.connectors) ? m.connectors.filter(isObject).filter((c) => isObject(c.load)) : []);
    const was = new Map(sources(publishedModel).map((c) => [textOf(c.id), json(c)]));
    return {
        recipe: new Set(recipes.filter((p) => p.changed).map((p) => p.key)),
        measure: new Set(measures.filter((p) => p.changed).map((p) => p.key)),
        load: new Set(sources(model).filter((c) => was.get(textOf(c.id)) !== json(c)).map((c) => textOf(c.id))),
    };
}

/**
 * The advice lines for a recipe or a measure the publication changes: it reads a table that holds more
 * than the limit of rows (the counts the app keeps, never the planner's estimate), and it has no test
 * of its own. Neither stops anything: a line that needs nothing.
 */
export function dataAdviceLines(publishedModel: unknown, model: unknown, rows: Record<string, number>, tests: ReadonlyArray<{ kind: string; target: Obj }>, limit = scanRowLimit()): GateLine[] {
    const { recipes, measures } = dataParts(publishedModel, model);
    const out: GateLine[] = [];
    for (const [kind, list] of [['recipe', recipes], ['measure', measures]] as const) {
        for (const p of list.filter((x) => x.changed)) {
            const biggest = Math.max(0, ...p.reads.map((k) => Number(rows[k]) || 0));
            if (limit > 0 && biggest > limit) {
                const words = say(`studio_golive.scan_warning_${kind}`, { name: p.name, rows: rowsText(biggest) });
                out.push({ key: `scan_warning_${kind}:${p.key}`, code: `scan_warning_${kind}`, need: 'info', subject: p.key, text: words.text, msg: words.msg });
            }
            if (!testedData(tests, kind, p.key)) {
                const words = say(`studio_golive.untested_${kind}`, { name: p.name });
                out.push({ key: `untested_${kind}:${p.key}`, code: `untested_${kind}`, need: 'info', subject: p.key, text: words.text, msg: words.msg });
            }
        }
    }
    return out;
}
