/**
 * App Studio data model: what the warehouse words must look like (core/dataEngine/dataModel/
 * warehouseWords.mts says what they mean). Silent for a model that does not use them, so every
 * model saved before them validates as it did.
 *
 *   table.layer          one of TABLE_LAYERS. A raw table has no linked source, no derive rules
 *                        and no other access than the owner's (the canonicalizer writes that
 *                        block), and only the field types a source value can have.
 *   table.recipe, keys   a model table's (modelTableValidate.mts)
 *   table.subjectFields  the field keys that identify a person in the table (an erase request
 *                        finds the person's rows by them), each a field of the table, at most 20.
 *   table.notPersonal    the field keys a person decided hold no personal data (the register of
 *                        personal data stops proposing them): fields of the table, at most
 *                        MAX_NOT_PERSONAL, none of them a subject field too.
 *   connector.load       the closed load block of a source: its raw `target`, `strategy`, `key`,
 *                        `cursor`, `paging`, `deletes` (with `tombstone` for "tombstoneField"),
 *                        `schedule` and `formats` (per field how the source writes its dates and
 *                        numbers, warehouse/valueFormats.mts). A connector has a sync
 *                        block or a load block, never both, and one raw table has one source.
 */

import { createRequire } from 'node:module';

import {
    LOAD_CONNECTOR_KINDS, LOAD_CURSOR_KINDS, LOAD_DELETES, LOAD_PAGING_KINDS, LOAD_STRATEGIES,
    MAX_LOAD_KEY_FIELDS, RAW_FIELD_TYPES, TABLE_LAYERS, isRawTable, modelVersionNeeded,
} from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { freshnessErrors, versionErrors } from '../warehouse/databaseSourceRules.mts';
import { groupNearLiveErrors } from './groupGate.mts';
import { formatsErrors } from '../warehouse/valueFormats.mts';
import { modelTableErrors } from './modelTableValidate.mts';
import { warehouseLimitErrors } from './warehouseLimits.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_SUBJECT_FIELDS = 20;
const MAX_NOT_PERSONAL = 200;
// Only the words a load run acts on: a word without behaviour is refused, not silently ignored.
const LOAD_KEYS = new Set(['target', 'strategy', 'key', 'cursor', 'paging', 'deletes', 'tombstone', 'schedule', 'formats', 'version', 'freshness']);
const MAX_TOMBSTONE_VALUES = 20;
const CURSOR_KEYS = new Set(['field', 'kind', 'overlapSeconds', 'timezone', 'param']);
const PAGING_KEYS = new Set(['kind', 'path', 'param', 'pageSize', 'limitParam', 'maxPages']);
const MAX_OVERLAP_SECONDS = 86400;
// A minute: the operator's floor (STUDIO_WH_MIN_POLL_SECONDS) is applied by the clock, not by the definition.
const MIN_LOAD_MINUTES = 1;
const MAX_LOAD_MINUTES = 7 * 24 * 60;

function fieldKeysOf(table: Obj): Set<string> {
    const fields = Array.isArray(table.fields) ? table.fields : [];
    return new Set(fields.filter(isObject).map((f) => String(f.key)));
}

function unknownKeys(value: Obj, allowed: Set<string>, where: string): string[] {
    const extra = Object.keys(value).filter((k) => !allowed.has(k));
    return extra.length ? [`${where} has unknown keys: ${extra.join(', ')}`] : [];
}

function wholeIn(v: unknown, min: number, max: number): boolean {
    return Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
}

function rawTableErrors(table: Obj, where: string): string[] {
    const out: string[] = [];
    if (table.source !== undefined) out.push(`${where} is a raw table: it is filled by its load run and cannot link a source table`);
    if (table.derive !== undefined || table.deriveDetails !== undefined) out.push(`${where} is a raw table: it holds the source's values as they came, without derive rules`);
    const access = isObject(table.access) ? table.access : {};
    const rolesGiven = isObject(access.roles) && Object.keys(access.roles).length > 0;
    const rulesGiven = isObject(access.rowFilters) && Object.keys(access.rowFilters).length > 0;
    if (access.default !== 'owner' || rolesGiven || rulesGiven) out.push(`${where} is a raw table: only the owner reads it (access.default "owner", no roles, no row rules)`);
    const fields = Array.isArray(table.fields) ? table.fields : [];
    fields.forEach((f, i) => {
        if (isObject(f) && typeof f.type === 'string' && !RAW_FIELD_TYPES.includes(f.type)) {
            out.push(`${where}.fields[${i}] has type "${f.type}": a raw table holds only ${RAW_FIELD_TYPES.join(', ')}`);
        }
    });
    return out;
}

function tableErrors(table: unknown, where: string, model?: unknown): string[] {
    if (!isObject(table)) return [];
    const out: string[] = [];
    if (table.layer !== undefined && !TABLE_LAYERS.includes(String(table.layer))) {
        out.push(`${where}.layer must be one of ${TABLE_LAYERS.join(', ')}`);
    }
    if (isRawTable(table)) out.push(...rawTableErrors(table, where));
    out.push(...modelTableErrors(model, table, where));
    if (table.subjectFields !== undefined) {
        const keys = fieldKeysOf(table);
        const sf = table.subjectFields;
        if (!Array.isArray(sf) || sf.length > MAX_SUBJECT_FIELDS) {
            out.push(`${where}.subjectFields must be a list of at most ${MAX_SUBJECT_FIELDS} field keys`);
        } else {
            const bad = sf.filter((k) => typeof k !== 'string' || !keys.has(k));
            if (bad.length) out.push(`${where}.subjectFields names ${bad.map((k) => JSON.stringify(k)).join(', ')}, not a field of the table`);
            if (new Set(sf).size !== sf.length) out.push(`${where}.subjectFields names a field twice`);
        }
    }
    out.push(...notPersonalErrors(table, where));
    return out;
}

/** `notPersonal`: field keys of the table, each once, none of them a subject field as well. */
function notPersonalErrors(table: Obj, where: string): string[] {
    const np = table.notPersonal;
    if (np === undefined) return [];
    if (!Array.isArray(np) || np.length > MAX_NOT_PERSONAL) return [`${where}.notPersonal must be a list of at most ${MAX_NOT_PERSONAL} field keys`];
    const keys = fieldKeysOf(table);
    const out: string[] = [];
    const bad = np.filter((k) => typeof k !== 'string' || !keys.has(k));
    if (bad.length) out.push(`${where}.notPersonal names ${bad.map((k) => JSON.stringify(k)).join(', ')}, not a field of the table`);
    if (new Set(np).size !== np.length) out.push(`${where}.notPersonal names a field twice`);
    const subjects = new Set(Array.isArray(table.subjectFields) ? table.subjectFields : []);
    const both = np.filter((k) => subjects.has(k));
    if (both.length) out.push(`${where}.notPersonal names ${both.map((k) => JSON.stringify(k)).join(', ')}, which subjectFields marks as personal`);
    return out;
}

function cursorErrors(cursor: unknown, keys: Set<string>, where: string): string[] {
    if (!isObject(cursor)) return [`${where} must be an object { field, kind, overlapSeconds?, timezone? }`];
    const out = unknownKeys(cursor, CURSOR_KEYS, where);
    if (typeof cursor.field !== 'string' || !keys.has(cursor.field)) out.push(`${where}.field must be a field of the target table`);
    if (!LOAD_CURSOR_KINDS.includes(String(cursor.kind))) out.push(`${where}.kind must be one of ${LOAD_CURSOR_KINDS.join(', ')}`);
    if (cursor.overlapSeconds !== undefined && !wholeIn(cursor.overlapSeconds, 0, MAX_OVERLAP_SECONDS)) out.push(`${where}.overlapSeconds must be a whole number from 0 to ${MAX_OVERLAP_SECONDS}`);
    if (cursor.timezone !== undefined && (typeof cursor.timezone !== 'string' || !cursor.timezone || cursor.timezone.length > 64)) out.push(`${where}.timezone must be a time zone name`);
    if (cursor.param !== undefined && (typeof cursor.param !== 'string' || !/^[a-zA-Z0-9_]{1,64}$/.test(cursor.param))) out.push(`${where}.param must be a parameter name`);
    return out;
}

function pagingErrors(paging: unknown, where: string): string[] {
    if (!isObject(paging)) return [`${where} must be an object { kind, path?, param?, pageSize? }`];
    const out = unknownKeys(paging, PAGING_KEYS, where);
    if (!LOAD_PAGING_KINDS.includes(String(paging.kind))) out.push(`${where}.kind must be one of ${LOAD_PAGING_KINDS.join(', ')}`);
    for (const k of ['path', 'param', 'limitParam']) {
        if (paging[k] !== undefined && (typeof paging[k] !== 'string' || !paging[k] || (paging[k] as string).length > 200)) out.push(`${where}.${k} must be a short text`);
    }
    if (paging.param === undefined) out.push(`${where}.param names the placeholder of the connector's address that takes the page`);
    if (paging.pageSize !== undefined && !wholeIn(paging.pageSize, 1, 10000)) out.push(`${where}.pageSize must be a whole number from 1 to 10000`);
    if (paging.maxPages !== undefined && !wholeIn(paging.maxPages, 0, 1_000_000)) out.push(`${where}.maxPages must be a whole number (0: no limit)`);
    return out;
}

function scheduleErrors(schedule: unknown, where: string): string[] {
    if (schedule === null) return [];
    if (!isObject(schedule) || !wholeIn(schedule.everyMinutes, MIN_LOAD_MINUTES, MAX_LOAD_MINUTES)) {
        return [`${where} must be { everyMinutes } with a whole number from ${MIN_LOAD_MINUTES} to ${MAX_LOAD_MINUTES}`];
    }
    return unknownKeys(schedule, new Set(['everyMinutes']), where);
}

function keyErrors(key: unknown, keys: Set<string>, where: string): string[] {
    if (!Array.isArray(key) || key.length < 1 || key.length > MAX_LOAD_KEY_FIELDS) return [`${where} must list 1 to ${MAX_LOAD_KEY_FIELDS} fields of the target table that identify a row`];
    const bad = key.filter((k) => typeof k !== 'string' || !keys.has(k));
    if (bad.length) return [`${where} names ${bad.map((k) => JSON.stringify(k)).join(', ')}, not a field of the target table`];
    return new Set(key).size === key.length ? [] : [`${where} names a field twice`];
}

/** The load block's own shape, with the raw target it names (null when it names none). */
function loadBlockErrors(load: Obj, target: Obj | null, where: string): string[] {
    const keys = target ? fieldKeysOf(target) : new Set<string>();
    const out = unknownKeys(load, LOAD_KEYS, where);
    if (!LOAD_STRATEGIES.includes(String(load.strategy))) out.push(`${where}.strategy must be one of ${LOAD_STRATEGIES.join(', ')}`);
    if (target) out.push(...keyErrors(load.key, keys, `${where}.key`));
    if (load.strategy === 'incremental' && load.cursor === undefined) out.push(`${where}.cursor is required for strategy "incremental"`);
    if (load.cursor !== undefined && target) out.push(...cursorErrors(load.cursor, keys, `${where}.cursor`));
    if (load.paging !== undefined) out.push(...pagingErrors(load.paging, `${where}.paging`));
    if (load.schedule !== undefined) out.push(...scheduleErrors(load.schedule, `${where}.schedule`));
    if (load.formats !== undefined) out.push(...formatsErrors(load.formats, keys, `${where}.formats`));
    if (load.freshness !== undefined) out.push(...freshnessErrors(load.freshness, `${where}.freshness`));
    out.push(...versionErrors(load, keys, `${where}.version`), ...pushErrors(load, where));
    return [...out, ...deletesErrors(load, where)];
}

/** A push source takes what its senders send: no cursor, no paging, no schedule and no reconcile of its own. */
function pushErrors(load: Obj, where: string): string[] {
    if (load.strategy !== 'push') return [];
    const out: string[] = [];
    for (const k of ['cursor', 'paging', 'schedule']) if (load[k] !== undefined) out.push(`${where}.${k} is not for strategy "push": the source sends its rows when it has them`);
    if (load.deletes !== undefined && load.deletes !== 'none') out.push(`${where}.deletes is not for strategy "push": a copy of a row that is older than the one the table has is never written, so a delete has no place in an inbox`);
    return out;
}

/** The field a source marks deleted rows in, and the values that mean "deleted". */
function tombstoneErrors(load: Obj, where: string): string[] {
    const t = load.tombstone;
    if (load.deletes !== 'tombstoneField') return t === undefined ? [] : [`${where}.tombstone is only for deletes "tombstoneField"`];
    if (!isObject(t) || typeof t.field !== 'string' || !t.field || t.field.length > 200) return [`${where}.tombstone must be { field, values? }: the source's field that marks a deleted row`];
    const out = unknownKeys(t, new Set(['field', 'values']), `${where}.tombstone`);
    const values = t.values;
    if (values !== undefined && (!Array.isArray(values) || !values.length || values.length > MAX_TOMBSTONE_VALUES || values.some((v) => !['string', 'number', 'boolean'].includes(typeof v) || String(v).length > 100))) {
        out.push(`${where}.tombstone.values must list 1 to ${MAX_TOMBSTONE_VALUES} short values that mean "deleted"`);
    }
    return out;
}

/** What a load does with rows its source no longer has. A reconcile needs a full read. */
function deletesErrors(load: Obj, where: string): string[] {
    const tomb = tombstoneErrors(load, where);
    if (load.deletes === undefined) return tomb;
    if (!LOAD_DELETES.includes(String(load.deletes))) return [`${where}.deletes must be one of ${LOAD_DELETES.join(', ')}`];
    if (load.deletes === 'reconcile' && load.strategy !== 'full') return [`${where}.deletes "reconcile" needs strategy "full": only a full read shows which rows the source no longer has`];
    return tomb;
}

function connectorLoadErrors(conn: Obj, where: string, rawById: Map<string, Obj>, targets: Map<string, string>): string[] {
    const load = conn.load as Obj;
    const out: string[] = [];
    if (!LOAD_CONNECTOR_KINDS.includes(String(conn.kind))) out.push(`${where}.load is only for a source of kind ${LOAD_CONNECTOR_KINDS.join(', ')}`);
    const pushes = isObject(conn.load) && conn.load.strategy === 'push';
    if (pushes !== (conn.kind === 'push')) out.push(`${where}: a source of kind "push" loads with strategy "push", and only that kind does`);
    if (conn.sync !== undefined && conn.sync !== null) out.push(`${where} has a sync block and a load block: a source fills an app table (sync) or a raw table (load), not both`);
    const targetId = typeof load.target === 'string' ? load.target : '';
    const target = rawById.get(targetId) || null;
    // A target that is gone was mostly its raw table, removed on its own: say so plainly, as the table goes with its source.
    if (!target && targetId) out.push(`${where}.load.target "${targetId}" is not a raw table in this model. The source ${JSON.stringify(String(conn.name || conn.id || ''))} loads into it, and a source's raw table goes with its source: remove the source in Data → Sources instead of its table`);
    else if (!target) out.push(`${where}.load.target must be the id of a raw table in this model`);
    else if (targets.has(targetId)) out.push(`${where}.load.target "${targetId}" is already the target of ${targets.get(targetId)}: a raw table has one source`);
    else targets.set(targetId, where);
    out.push(...loadBlockErrors(load, target, `${where}.load`));
    return out;
}

/** The errors of the warehouse words of a model; none for a model that does not use them. */
export function warehouseModelErrors(model: unknown): string[] {
    if (!isObject(model)) return [];
    const out: string[] = [];
    const need = modelVersionNeeded(model);
    if (Number.isInteger(model.modelVersion) && (model.modelVersion as number) < need) {
        out.push(`the model uses warehouse words (layer, subjectFields, load), which need modelVersion ${need}`);
    }
    if (need > 1) out.push(...warehouseLimitErrors(model));
    out.push(...groupNearLiveErrors(model, envInt('STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES', 15, { min: 0 })));
    const tables = Array.isArray(model.tables) ? model.tables : [];
    tables.forEach((t, i) => out.push(...tableErrors(t, `tables[${i}]`, model)));
    const rawById = new Map<string, Obj>();
    for (const t of tables) if (isObject(t) && isRawTable(t) && typeof t.id === 'string') rawById.set(t.id, t);
    const targets = new Map<string, string>();
    const conns = Array.isArray(model.connectors) ? model.connectors : [];
    conns.forEach((c, i) => {
        if (isObject(c) && c.load !== undefined) {
            if (!isObject(c.load)) out.push(`connectors[${i}].load must be an object`);
            else out.push(...connectorLoadErrors(c, `connectors[${i}]`, rawById, targets));
        }
    });
    return out;
}
