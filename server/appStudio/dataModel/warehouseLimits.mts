/**
 * The local limits of a data model that uses the warehouse words, read from the env at every check
 * (0: no limit). They hold on every save and on every import, also of a model an installation with
 * higher limits wrote: the refusal names the env value, so the person who imports knows what this
 * installation allows.
 *
 *   STUDIO_WH_MAX_TABLES                 raw tables in one model (the app's own tables keep their
 *                                        own cap of DATA_LIMITS.MAX_TABLES_PER_APP)
 *   STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE   fields of one raw table (an app table keeps
 *                                        DATA_LIMITS.MAX_FIELDS_PER_TABLE)
 *   STUDIO_WH_MAX_LOAD_SOURCES           connectors with a load block (they count among the
 *                                        connectors of the model as well)
 *   STUDIO_WH_MAX_DATA_MODEL_BYTES       the model as JSON, in bytes
 */

import { createRequire } from 'node:module';

import { isLayerTable, isRawTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type WarehouseLimits = { maxTables: number; maxFieldsPerRawTable: number; maxLoadSources: number; maxModelBytes: number };

export function warehouseLimits(): WarehouseLimits {
    return {
        maxTables: envInt('STUDIO_WH_MAX_TABLES', 100, { min: 0 }),
        maxFieldsPerRawTable: envInt('STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE', 300, { min: 0 }),
        maxLoadSources: envInt('STUDIO_WH_MAX_LOAD_SOURCES', 20, { min: 0 }),
        maxModelBytes: envInt('STUDIO_WH_MAX_DATA_MODEL_BYTES', 4 * 1024 * 1024, { min: 0 }),
    };
}

const over = (n: number, cap: number) => cap > 0 && n > cap;

/** The refusals of the limits above, each a sentence that names its env value. */
export function warehouseLimitErrors(model: Obj, limits: WarehouseLimits = warehouseLimits()): string[] {
    const out: string[] = [];
    const tables = Array.isArray(model.tables) ? model.tables : [];
    const layered = tables.filter((t): t is Obj => isObject(t) && isLayerTable(t));
    const rawCount = layered.filter((t) => isRawTable(t)).length;
    if (over(layered.length, limits.maxTables)) {
        const what = rawCount === layered.length ? 'raw tables' : 'raw and model tables';
        out.push(`the model has ${layered.length} ${what}; this installation allows ${limits.maxTables} (STUDIO_WH_MAX_TABLES)`);
    }
    // A model table holds what its recipe keeps of raw tables: the same limit on its width.
    for (const t of layered) {
        const fields = Array.isArray(t.fields) ? t.fields.length : 0;
        if (over(fields, limits.maxFieldsPerRawTable)) {
            out.push(`the ${isRawTable(t) ? 'raw' : 'model'} table "${String(t.key)}" has ${fields} fields; this installation allows ${limits.maxFieldsPerRawTable} per raw table (STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE)`);
        }
    }
    const conns = Array.isArray(model.connectors) ? model.connectors : [];
    const sources = conns.filter((c) => isObject(c) && isObject(c.load)).length;
    if (over(sources, limits.maxLoadSources)) {
        out.push(`the model has ${sources} sources that load raw tables; this installation allows ${limits.maxLoadSources} (STUDIO_WH_MAX_LOAD_SOURCES)`);
    }
    const bytes = Buffer.byteLength(JSON.stringify(model), 'utf8');
    if (over(bytes, limits.maxModelBytes)) {
        out.push(`the data model takes ${bytes} bytes; this installation allows ${limits.maxModelBytes} (STUDIO_WH_MAX_DATA_MODEL_BYTES)`);
    }
    return out;
}
