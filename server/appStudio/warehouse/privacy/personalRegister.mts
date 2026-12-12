/**
 * The register of personal data in an app: per table and column what is treated as personal, why,
 * who reads it, how long it is kept as far as the product knows, and where it travels. The owner's
 * alone. It reports what the product records and says what it does not:
 *
 *   marked     a column of the table's `subjectFields`: a person marked it (in the source wizard, where
 *              the scan may have ticked it first, or in the source's settings, or here). The product
 *              does not record who ticked it or when, nor whether the scan proposed it first.
 *   name       its name says it holds personal data (core/privacy/personalColumns.js kindFromName). It
 *              is treated as personal on every path until a person decides "not personal" for it (a name
 *              can be wrong: a customer number is no person); that decision travels to what is made from it.
 *   inherited  a column of a model table (or an app table's lookup, rollup or formula) that is made
 *              from a personal column: the mark travels (personalKeys.mts personalFieldsOf), with the
 *              columns it comes from.
 *
 *   The scan   `scanTable`: the same check the source wizard runs on a first page (inspectSource.mts
 *              classifyColumns, the guard over each text column, and valuePatterns.mts for e-mail, IBAN and phone
 *              without the guard), here over a sample of rows the app
 *              already loaded, for the columns nobody has decided about yet. It proposes; nothing is
 *              marked until a person decides. Answers kinds and counts, never a value.
 *   A decision `decideColumn`: "personal" adds the column to the table's subject fields, "not personal"
 *              takes it out and puts it in `notPersonal`, so the scan stops proposing it. Saved through
 *              the source's own settings (wizard.mts wizardSettings), audited.
 *
 * Decisions are taken on loaded data (a raw table): that is where data arrives and where an erase
 * finds a person. A model table inherits; an app table's marks are its own and shown here as they are.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable, loadSources } from '../../../core/dataEngine/dataModel/warehouseWords.mts';
import { recipeRoots } from '../../../core/dataEngine/queryCompilerRecipe.mts';
import { auditWarehouse } from '../audit.mts';
import { classifyColumns, UNSCANNED, type InspectColumn, type Scan } from '../inspectSource.mts';
import { patternKind } from './valuePatterns.mts';
import { personalColumnsOf, personalFieldsOf } from '../personalKeys.mts';
import { accessGrid, kindOf, type AccessGrid, type TableKind } from './accessView.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { envInt } = nodeRequire('../../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);
const fieldName = (t: Obj, key: string): string => str(fieldsOf(t).find((f) => f.key === key)?.name) || key;
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
/** The kind a column's name says it holds, or null (core/privacy/personalColumns.js). */

export type Origin = 'marked' | 'name' | 'inherited';
/** How long the column's rows are kept, as far as the product knows: with the source, until a refresh, or not known. */
export type Retention = 'with_source' | 'until_refresh' | 'unknown';

export type RegisterColumn = {
    tableId: string; table: string; tableKind: TableKind; column: string; name: string;
    kind: string; origin: Origin;
    /** The columns an inherited mark comes from, by table and column name. */
    from: Array<{ table: string; column: string }>;
    /** The roles that read the column (the owner always does). */
    seenBy: string[];
    /** The model tables a column of loaded data travels to. */
    travelsTo: string[];
    retention: Retention;
};

export type RegisterTable = { tableId: string; name: string; kind: TableKind; sourceId: string | null; notPersonal: string[]; decidable: boolean };

export type PersonalRegister = { grid: AccessGrid; columns: RegisterColumn[]; tables: RegisterTable[] };

/** Why a column is personal: marked on the table, made from a personal column (the mark travels), or by its name. */
function originOf(table: Obj, key: string, from: readonly unknown[]): Origin {
    if (listOf(table.subjectFields).includes(key)) return 'marked';
    if (from.length) return 'inherited';
    if (Object.hasOwn(personalColumnsOf(table, { names: true }), key) && isRawOrModel(table)) return 'name';
    return 'inherited';
}

const isRawOrModel = (t: Obj): boolean => isRawTable(t) || isModelTable(t);

/** The personal columns of the input tables a model table's column is made from. */
function fromOf(model: unknown, table: Obj, key: string): Array<{ table: string; column: string }> {
    if (!isModelTable(table)) return [];
    const reads = recipeRoots(model, table).reads.get(key) ?? [];
    const out: Array<{ table: string; column: string }> = [];
    for (const r of reads) {
        const input = tablesOf(model).find((t) => t.id === r.table);
        if (input && Object.hasOwn(personalFieldsOf(model, input), r.field)) out.push({ table: str(input.name) || str(input.key), column: fieldName(input, r.field) });
    }
    return out;
}

/** The model tables a column of raw table `raw` reaches through their recipes. */
function travelsOf(model: unknown, raw: Obj, key: string): string[] {
    if (!isRawTable(raw)) return [];
    return tablesOf(model).filter(isModelTable)
        .filter((t) => [...recipeRoots(model, t).reads.values()].some((reads) => reads.some((r) => r.table === raw.id && r.field === key)))
        .map((t) => str(t.name) || str(t.key));
}

function retentionOf(t: Obj): Retention {
    if (isRawTable(t)) return 'with_source';
    return isModelTable(t) ? 'until_refresh' : 'unknown';
}

/** The register of an app's model. */
export function personalRegister(model: unknown): PersonalRegister {
    const grid = accessGrid(model);
    const columns: RegisterColumn[] = [];
    for (const t of tablesOf(model).filter((x) => typeof x.id === 'string')) {
        const row = grid.tables.find((g) => g.tableId === t.id);
        for (const [key, kind] of Object.entries(personalFieldsOf(model, t))) {
            const seenBy = row ? Object.entries(row.cells).filter(([, c]) => c.reads !== 'none' && !c.hidden.includes(key)).map(([role]) => role) : [];
            const from = fromOf(model, t, key);
            columns.push({
                tableId: str(t.id), table: str(t.name) || str(t.key), tableKind: kindOf(t), column: key, name: fieldName(t, key),
                kind, origin: originOf(t, key, from), from, seenBy, travelsTo: travelsOf(model, t, key), retention: retentionOf(t),
            });
        }
    }
    const sources = loadSources(model);
    const tables = tablesOf(model).filter((x) => typeof x.id === 'string').map((t) => {
        const source = isRawTable(t) ? sources.find((c) => isObject(c.load) && c.load.target === t.id) : undefined;
        return { tableId: str(t.id), name: str(t.name) || str(t.key), kind: kindOf(t), sourceId: source ? str(source.id) : null, notPersonal: listOf(t.notPersonal), decidable: !!source };
    });
    return { grid, columns, tables };
}

// ── The scan ────────────────────────────────────────────────────────────────

/** Rows of loaded data the scan reads per table (STUDIO_WH_REGISTER_SCAN_ROWS, default 200; 0: the scan's own cap). */
export function scanRows(): number {
    return envInt('STUDIO_WH_REGISTER_SCAN_ROWS', 200, { min: 0 });
}

export type ScanProposal = { column: string; name: string; kind: string; confidence: string };
/** `unchecked`: the columns the guard could not read (keys), `uncheckedNames` the same as the screen names them. */
export type ScanAnswer = { tableId: string; sampled: number; proposals: ScanProposal[]; unchecked: string[]; uncheckedNames: string[] };

export type RegisterApp = { id: string; userId: string; organizationId?: string | null };

export interface RegisterDeps {
    getModel(app: RegisterApp): Promise<Obj | null>;
    /** A read-only statement in the app's schema, as the owner. */
    read(app: RegisterApp, sql: string, params: unknown[]): Promise<Obj[]>;
    /** A guard request over one column's text, or null without a guard (toolDeps.mts scan). */
    scan: Scan;
    /** The source's settings saved as the panel saves them (wizard.mts wizardSettings). */
    saveSettings(app: RegisterApp, sourceId: string, s: { subjectFields: string[]; notPersonal: string[] }): Promise<unknown>;
    audit: typeof auditWarehouse;
}

export function realRegisterDeps(): RegisterDeps {
    const store = () => nodeRequire('../../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> };
    return {
        getModel: async (app) => (await store().getDataModel(app.id, app.userId))?.model ?? null,
        read: async (app, sql, params) => (await (nodeRequire('../../../stores/studioAppDbStore') as { query: (o: string, a: string, s: string, p: unknown[], opts: { kind: string }) => Promise<{ rows: Obj[] }> }).query(app.userId, app.id, sql, params, { kind: 'preview' })).rows,
        scan: (text) => (nodeRequire('../toolDeps.mts') as typeof import('../toolDeps.mts')).toolDeps.scan(text),
        saveSettings: (app, sourceId, s) => (nodeRequire('../wizard.mts') as typeof import('../wizard.mts')).wizardSettings(app, sourceId, s),
        audit: auditWarehouse,
    };
}

async function rawTableOf(app: RegisterApp, tableId: string, deps: Pick<RegisterDeps, 'getModel'>): Promise<{ model: Obj; table: Obj }> {
    const model = await deps.getModel(app);
    const table = tablesOf(model).find((t) => t.id === tableId && isRawTable(t));
    if (!model || !table) throw new HttpError(404, 'table_not_found', 'This app has no loaded data with that id.');
    return { model, table };
}

/** The columns nobody has decided about yet: not marked, not decided not personal, not personal by their name. */
function undecided(table: Obj): Obj[] {
    const decided = new Set([...listOf(table.subjectFields), ...listOf(table.notPersonal), ...Object.keys(personalColumnsOf(table, { names: true }))]);
    return fieldsOf(table).filter((f) => typeof f.key === 'string' && !decided.has(f.key));
}

/** Scan a sample of a raw table's rows for personal data in the columns nobody decided about; proposes, changes nothing. */
export async function scanTable(app: RegisterApp, tableId: string, deps: RegisterDeps = realRegisterDeps()): Promise<ScanAnswer> {
    const { table } = await rawTableOf(app, tableId, deps);
    const fields = undecided(table);
    if (!fields.length) return { tableId, sampled: 0, proposals: [], unchecked: [], uncheckedNames: [] };
    const limit = scanRows();
    const rows = await deps.read(app, `SELECT ${fields.map((f) => qi(str(f.key))).join(', ')} FROM ${qi(str(table.key))}${limit > 0 ? ` LIMIT ${limit}` : ''}`, []);
    const columns: InspectColumn[] = fields.map((f) => {
        const k = str(f.key);
        const filled = rows.filter((r) => r[k] !== null && r[k] !== undefined && String(r[k]).trim() !== '').length;
        return { key: k, type: str(f.type, 'text') === 'json' ? 'json' : str(f.type, 'text'), filled, distinct: 0, keyCandidate: false, cursorCandidate: false };
    });
    const found = await classifyColumns(rows, columns, deps.scan);
    const proposals = found.filter((c) => c.by === 'values').map((c) => ({ column: c.key, name: fieldName(table, c.key), kind: c.kind, confidence: c.confidence }));
    // Without the guard (or where it found nothing) a column of e-mail addresses, IBANs or phone
    // numbers is still proposed by the pattern check.
    const proposed = new Set(proposals.map((p) => p.column));
    for (const c of columns) {
        if (proposed.has(c.key) || !c.filled || !['text', 'json'].includes(c.type)) continue;
        const kind = patternKind(rows.map((r) => r[c.key]));
        if (kind) proposals.push({ column: c.key, name: fieldName(table, c.key), kind, confidence: 'pattern' });
    }
    const unchecked = found.filter((c) => c.by === UNSCANNED).map((c) => c.key);
    return { tableId, sampled: rows.length, proposals, unchecked, uncheckedNames: unchecked.map((k) => fieldName(table, k)) };
}

export type Decision = 'personal' | 'not_personal';

/** A person's decision about one column of loaded data, saved through the source's settings; audited. */
export async function decideColumn(app: RegisterApp, input: { tableId: string; column: string; decision: Decision }, userId: string, deps: RegisterDeps = realRegisterDeps()): Promise<{ tableId: string; column: string; decision: Decision; subjectFields: string[]; notPersonal: string[] }> {
    const { model, table } = await rawTableOf(app, input.tableId, deps);
    if (!fieldsOf(table).some((f) => f.key === input.column)) throw new HttpError(404, 'column_not_found', 'This table has no column with that key.');
    const source = loadSources(model).find((c) => isObject(c.load) && c.load.target === input.tableId);
    if (!source) throw new HttpError(409, 'no_source', 'This table has no source any more, so its settings cannot change.');
    const subjects = listOf(table.subjectFields).filter((k) => k !== input.column);
    const notPersonal = listOf(table.notPersonal).filter((k) => k !== input.column);
    if (input.decision === 'personal') subjects.push(input.column); else notPersonal.push(input.column);
    await deps.saveSettings(app, str(source.id), { subjectFields: subjects, notPersonal });
    await deps.audit('studio_wh_personal_mark', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId: input.tableId, column: input.column, decision: input.decision });
    return { tableId: input.tableId, column: input.column, decision: input.decision, subjectFields: subjects, notPersonal };
}
