/**
 * The type of an app code input bound to measures (`{ kind: 'measures', measures, by?, pick? }`),
 * for code/envTypes.mts: what the runtime hands the block (agent-hub …/runtime/measureBinding.ts
 * measureValue), null until it is there.
 *
 *   one measure, no `by`   its number: 'number | null' (a min or max of a date: 'string | null')
 *   otherwise              the rows the read answers (appStudio/measureRead.mts), one per group,
 *                          a column per `by` entry and per measure:
 *                          'Array<{ ordered_on_month: string | number | null; revenue?: number | null }> | null'
 *   with `pick`            BfJson (one cell or one row, as the pick says)
 *
 * A group column is a text or a number (a date level is a text such as "2026-01"); a measure is a
 * number, empty (null) where nothing was counted or a division had zero below it. A measure the
 * model does not hold is left out (the read refuses it); a measure hidden from the viewer's role is
 * left out of the rows at run time, so every measure column is optional.
 */

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/;
const propKey = (name: string): string => (IDENT.test(name) ? name : JSON.stringify(name));
const DATE_FIELD_TYPES = new Set(['date', 'datetime']);

/** The column name of one `by` entry, as the compiler names it (measureCompiler.mts byColumn). */
function byAlias(entry: unknown): string | null {
    if (!isObject(entry)) return null;
    if (typeof entry.as === 'string' && entry.as) return entry.as;
    if (typeof entry.date === 'string' && typeof entry.level === 'string') return `${entry.date}_${entry.level}`;
    const path = typeof entry.path === 'string' ? entry.path : typeof entry.field === 'string' ? entry.field : '';
    return path ? path.split('.').join('_') : null;
}

/** 'string' for a min or max of a date field (the read answers the date as text), else 'number'. */
function measureTs(measure: Json, dataModel: Json): string {
    const agg = isObject(measure.agg) ? measure.agg : null;
    if (!agg || (agg.fn !== 'min' && agg.fn !== 'max') || typeof agg.field !== 'string') return 'number';
    const tables = Array.isArray(dataModel.tables) ? dataModel.tables.filter(isObject) : [];
    const table = tables.find((t) => t.id === measure.table || t.key === measure.table);
    const field = (Array.isArray(table?.fields) ? table.fields.filter(isObject) : []).find((f) => f.key === agg.field);
    return field && DATE_FIELD_TYPES.has(String(field.type)) ? 'string' : 'number';
}

export function measuresInputType(binding: unknown, dataModel: unknown): string {
    if (!isObject(binding) || binding.pick !== undefined) return 'BfJson';
    const model = isObject(dataModel) ? dataModel : {};
    const known = new Map((Array.isArray(model.measures) ? model.measures : [])
        .filter(isObject).filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const keys = (Array.isArray(binding.measures) ? binding.measures : []).filter((k): k is string => typeof k === 'string' && known.has(k));
    const groups = (Array.isArray(binding.by) ? binding.by : []).map(byAlias).filter((a): a is string => !!a);
    const ts = (k: string): string => measureTs(known.get(k) as Json, model);
    if (groups.length === 0 && Array.isArray(binding.measures) && binding.measures.length === 1) {
        return keys.length === 1 ? `${ts(keys[0])} | null` : 'BfJson';
    }
    const cols = [
        ...groups.map((g) => `${propKey(g)}: string | number | null`),
        ...keys.filter((k) => !groups.includes(k)).map((k) => `${propKey(k)}?: ${ts(k)} | null`),
    ];
    return cols.length ? `Array<{ ${cols.join('; ')} }> | null` : 'BfJson';
}
