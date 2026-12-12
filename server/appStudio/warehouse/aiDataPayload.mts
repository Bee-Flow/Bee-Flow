/**
 * The one way rows of an app or of a source reach the AI model: the builder's tools in the chat
 * and over MCP. Every tool that answers rows or source text sends them through here, and is in
 * APP_DATA_TOOLS (builderPrompt/appDataFrame.mts), so its answer goes inside the <app-data> frame.
 *
 *   1. PERSON COLUMNS go as a profile only (their kind, how many rows fill them, how many distinct
 *      values there are), never their values, unless the owner turned values on for that source
 *      or table (aiValues.mts, the Sources tab, audited). Which columns hold people:
 *        - `subjectFields` of the table (the owner said so);
 *        - on a raw table and a source, also every column whose NAME says so
 *          (core/privacy/personalColumns.js) and what the classification at inspection found
 *          (inspectSource.mts). The columns of an app's own tables are the owner's own design, so
 *          there only `subjectFields` count, as before.
 *   2. A ROW CAP: STUDIO_WH_AI_ROWS (20) rows of a raw table or a source; a tool keeps its own,
 *      lower or equal, cap for an app table.
 *   3. THE PRIVACY SHIELD as the organisation set it, on the rows of a raw table or a source (and a
 *      measure in a model that has them): the categories its tool policy strips from the
 *      results of internal tools are looked for in the text that is left (one guard request per
 *      column) and replaced by "[Category]". An object or a list (a REST source nests them) is read
 *      as its JSON. A cell goes out as far as the guard read it (MAX_SCAN_CELL characters, then
 *      "…"). When the guard cannot answer, that column's text is withheld: the organisation asked
 *      for those categories to stay out.
 *   4. THE FRAME: the caller's tool is in APP_DATA_TOOLS (the tests in this folder fail when one
 *      that answers rows is not).
 *
 * shapeToolResult applies it to the tools whose rows come from a module this folder does not own
 * (the measure query and a measure dataset's preview); app_query_data and the warehouse's own tools
 * call aiDataPayload themselves.
 */

import { createRequire } from 'node:module';

import { isLayerTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { descriptorPersonalKinds, measureGroupKinds, measureQueryKinds, personalFieldsOf, tableOf, tablesOf, type PersonalKinds } from './personalKeys.mts';

export { descriptorPersonalKinds, measureQueryKinds, personalColumnsOf, personalFieldsOf, tableOf, type PersonalKinds } from './personalKeys.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Rows of a raw table or a source the AI gets at most (STUDIO_WH_AI_ROWS, default 20; 0: no cap). */
export function aiRowCap(): number {
    return envInt('STUDIO_WH_AI_ROWS', 20, { min: 0 });
}

export type ColumnProfile = { key: string; kind: string; rows: number; filled: number; distinct: number };
export type ShieldNote = { categories: string[]; replaced: number; withheld?: string[] };
export type Payload = { rows: Obj[]; truncated: boolean; personalColumns?: ColumnProfile[]; shield?: ShieldNote };

export type PayloadInput = {
    /** The tool the rows go out with (the shield's policy is per tool). */
    tool: string;
    appId?: string | null;
    /** The app's owner: an opt-in counts only when this person gave it. */
    ownerId?: string | null;
    orgId?: string | null;
    rows: readonly Obj[];
    personal: PersonalKinds;
    /** At most this many rows (null or 0: all of them). */
    maxRows?: number | null;
    /** Columns never masked or scanned (a measure's numbers). */
    keep?: readonly string[];
    /** The source and table ids whose opt-in lets person values through. */
    optInIds?: readonly string[];
    /** Run the Privacy Shield over the text (default true; false for an app's own tables, as before). */
    shield?: boolean;
};

type Entity = { text?: unknown; category?: unknown; label?: unknown };

export interface PayloadDeps {
    /** The Privacy Shield categories the organisation strips from this tool's results ([]: none). */
    shieldCategories(orgId: string | null, tool: string): Promise<string[]>;
    /** One guard request; null when the guard cannot answer. */
    detect(text: string, categories: string[]): Promise<{ entities?: Entity[] } | null>;
    /** The ids (sources, tables) of the app whose person values the owner let through. */
    optedIn(appId: string, ownerId: string): Promise<ReadonlySet<string>>;
}

export function realPayloadDeps(): PayloadDeps {
    return {
        shieldCategories: async (orgId, tool) => {
            if (!orgId) return [];
            const shieldMod = nodeRequire('../../core/privacy/orgShield') as {
                resolveOrgShield: (id: string) => Promise<{ toolPiiPolicy?: unknown } | null>;
                blockCategoriesForTool: (policy: unknown, cls: string, tool: string) => string[] | undefined;
            };
            const shield = await shieldMod.resolveOrgShield(orgId);
            if (!shield) return [];
            return [...(shieldMod.blockCategoriesForTool(shield.toolPiiPolicy, 'internal', tool) || [])];
        },
        detect: async (text, categories) => {
            const pii = nodeRequire('../../core/privacy/piiDetection') as { detectPii: (t: string, c: string[] | null) => Promise<{ entities?: Entity[]; degraded?: boolean } | null> };
            const out = await pii.detectPii(text, categories);
            return out && !out.degraded ? out : null;
        },
        optedIn: (appId, ownerId) => (nodeRequire('./aiValues.mts') as typeof import('./aiValues.mts')).aiValueStore().optedInIds(appId, ownerId),
    };
}


const cellText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function profileOf(rows: readonly Obj[], key: string, kind: string): ColumnProfile {
    let filled = 0;
    const seen = new Set<string>();
    for (const r of rows) {
        const text = cellText(r[key]);
        if (!text) continue;
        filled += 1;
        if (seen.size < 10_000) seen.add(text);
    }
    return { key, kind, rows: rows.length, filled, distinct: seen.size };
}

/**
 * The most characters of one cell the shield reads. What goes out is what was read: a longer cell
 * is cut to this length (with "…"), so no text past the scanned part reaches the model.
 */
export const MAX_SCAN_CELL = 400;
const SCAN_SEPARATOR = '\n⁣\n';
const CUT_MARK = '…';

/** A cell the shield reads: text, or an object or a list as its JSON (a REST source nests them). */
const scannable = (v: unknown): boolean => typeof v === 'string' || (v !== null && typeof v === 'object');

/** The text of a cell as it goes out after the shield: at most MAX_SCAN_CELL characters of it. */
function scanText(v: unknown): string | null {
    if (!scannable(v)) return null;
    const text = typeof v === 'string' ? v : JSON.stringify(v);
    return text.length > MAX_SCAN_CELL ? text.slice(0, MAX_SCAN_CELL) : text;
}

/** Replace what the guard found in each text cell of a column by "[Category]"; null when it could not answer. */
async function shieldColumn(rows: Obj[], key: string, categories: string[], deps: PayloadDeps): Promise<number | null> {
    const cells = rows.map((r) => scanText(r[key]));
    const blob = cells.map((c) => c ?? '').join(SCAN_SEPARATOR);
    if (!blob.replace(/\s|⁣/g, '')) return 0;
    let answer: { entities?: Entity[] } | null = null;
    try { answer = await deps.detect(blob, categories); } catch { answer = null; }
    if (!answer) return null;
    const found = (Array.isArray(answer.entities) ? answer.entities : [])
        .map((e) => ({ text: typeof e.text === 'string' ? e.text : '', label: String(e.category ?? e.label ?? 'personal data') }))
        .filter((e) => e.text.trim().length > 1)
        .sort((a, b) => b.text.length - a.text.length);
    let replaced = 0;
    rows.forEach((r, i) => {
        let text = cells[i];
        if (text === null) return;
        const original = r[key];
        const whole = typeof original === 'string' ? original : JSON.stringify(original);
        for (const e of found) {
            if (!text.includes(e.text)) continue;
            text = text.split(e.text).join(`[${e.label}]`);
            replaced += 1;
        }
        // Only the part the guard read goes out; an object goes as the text it was read as.
        r[key] = whole.length > MAX_SCAN_CELL ? `${text}${CUT_MARK}` : (typeof original === 'string' || text !== whole ? text : original);
    });
    return replaced;
}

/** The columns the shield reads: text, object and list values outside the kept columns. */
function textColumns(rows: readonly Obj[], keep: ReadonlySet<string>): string[] {
    const keys = new Set<string>();
    for (const r of rows) for (const [k, v] of Object.entries(r)) if (scannable(v) && !keep.has(k)) keys.add(k);
    return [...keys];
}

async function applyShield(rows: Obj[], input: PayloadInput, keep: ReadonlySet<string>, deps: PayloadDeps): Promise<ShieldNote | null> {
    let categories: string[];
    try {
        categories = await deps.shieldCategories(input.orgId ?? null, input.tool);
    } catch {
        // The organisation's shield could not be read: nothing it might strip goes out.
        categories = ['*'];
    }
    if (!categories.length) return null;
    const note: ShieldNote = { categories: categories.filter((c) => c !== '*'), replaced: 0 };
    const withheld: string[] = [];
    for (const key of textColumns(rows, keep)) {
        const replaced = categories.includes('*') ? null : await shieldColumn(rows, key, categories, deps);
        if (replaced === null) {
            withheld.push(key);
            for (const r of rows) if (scannable(r[key])) r[key] = null;
        } else note.replaced += replaced;
    }
    if (withheld.length) note.withheld = withheld;
    return note;
}

/** The rows as they may go to the AI model (the four rules in the header). */
/** The person columns that stay masked: none when the owner let this source or table through. */
async function maskedColumns(input: PayloadInput, keep: ReadonlySet<string>, deps: PayloadDeps): Promise<Map<string, string>> {
    const personal = Object.entries(input.personal).filter(([k]) => !keep.has(k));
    if (!personal.length || !input.appId || !input.ownerId || !input.optInIds?.length) return new Map(personal);
    // An opt-in that cannot be read counts as none: the values stay masked.
    const opted = await deps.optedIn(input.appId, input.ownerId).catch(() => new Set<string>());
    return input.optInIds.some((id) => opted.has(id)) ? new Map() : new Map(personal);
}

export async function aiDataPayload(input: PayloadInput, deps: PayloadDeps = realPayloadDeps()): Promise<Payload> {
    const keep = new Set(input.keep ?? []);
    const masked = await maskedColumns(input, keep, deps);
    const all = input.rows.filter(isObject);
    const cap = input.maxRows && input.maxRows > 0 ? input.maxRows : 0;
    const kept = cap ? all.slice(0, cap) : all;
    const rows = kept.map((r) => {
        const out: Obj = {};
        for (const [k, v] of Object.entries(r)) if (!masked.has(k)) out[k] = v;
        return out;
    });
    const present = [...masked.keys()].filter((k) => all.some((r) => Object.hasOwn(r, k)));
    const shield = rows.length && input.shield !== false ? await applyShield(rows, input, keep, deps) : null;
    return {
        rows,
        truncated: cap > 0 && all.length > cap,
        ...(present.length ? { personalColumns: present.map((k) => profileOf(all, k, masked.get(k) as string)) } : {}),
        ...(shield ? { shield } : {}),
    };
}

/** The note the model reads next to masked rows, so it does not ask for the values again. */
export function payloadNote(p: Payload): string | null {
    const parts: string[] = [];
    if (p.personalColumns?.length) {
        parts.push(`Columns that hold personal data are shown as a profile only (personalColumns), not their values: ${p.personalColumns.map((c) => c.key).join(', ')}. The owner can let their values through per source or table in the Sources tab.`);
    }
    if (p.shield?.withheld?.length) parts.push(`The organisation's Privacy Shield could not check ${p.shield.withheld.join(', ')}, so their text is left out.`);
    else if (p.shield?.replaced) parts.push('The organisation\'s Privacy Shield replaced personal data in the text by its category.');
    return parts.length ? parts.join(' ') : null;
}

type Draft = Obj & { appId?: string | null; userId?: string; orgId?: string | null; dataModel?: unknown };

/** The ids whose opt-in counts for a table: the table and the source that loads it. */
export function optInIdsOf(model: unknown, table: Obj): string[] {
    const ids = [String(table.id)];
    for (const c of loadSources(model)) if ((c.load as Obj).target === table.id) ids.push(String(c.id));
    return ids;
}

/** Whether the model holds raw (layer) tables: then a measure may read their rows. */
const hasLayer = (model: unknown): boolean => tablesOf(model).some((t) => isLayerTable(t));

const measureKeysOf = (result: Obj, args: unknown): Set<string> => {
    const keys = new Set<string>();
    for (const c of Array.isArray(result.columns) ? result.columns.filter(isObject) : []) if (c.kind === 'measure' && typeof c.key === 'string') keys.add(c.key);
    // app_upsert_dataset sends the query as its descriptor, app_upsert_measure_dataset as its query.
    const descriptor = isObject(args) && isObject(args.descriptor) ? args.descriptor
        : isObject(args) && isObject(args.query) ? args.query : (isObject(args) ? args : {});
    for (const m of Array.isArray(descriptor.measures) ? descriptor.measures : []) if (typeof m === 'string') keys.add(m);
    return keys;
};

const inputOf = (draft: Draft, tool: string, rows: readonly Obj[], personal: PersonalKinds, extra: Partial<PayloadInput> = {}): PayloadInput => ({
    tool, appId: draft.appId ?? null, ownerId: draft.userId ?? null, orgId: draft.orgId ?? null, rows, personal, ...extra,
});

/** Put the payload's rows back on the answer under `key`, with its notes. */
function withPayload(result: Obj, key: string, p: Payload): Obj {
    const note = payloadNote(p);
    return {
        ...result, [key]: p.rows,
        ...(p.personalColumns ? { personalColumns: p.personalColumns } : {}),
        ...(note ? { _privacyNote: note } : {}),
    };
}

/** The measure query and a dataset's preview through aiDataPayload; every other answer as it is. */
export async function shapeToolResult<T>(name: string, args: unknown, draft: unknown, result: T, deps: PayloadDeps = realPayloadDeps()): Promise<T> {
    return (await shapeObject(name, args, draft, result, deps)) as T;
}

/**
 * The builder's dispatcher: shapeToolResult, and when it cannot run, a refusal in place of the
 * answer, so no rows go out unshaped.
 */
export async function shapedForModel<T>(name: string, args: unknown, draft: unknown, result: T): Promise<T | { error: string }> {
    try {
        return await shapeToolResult(name, args, draft, result);
    } catch (e) {
        return { error: `The rows of ${name} could not be prepared for the AI model: ${e instanceof Error ? e.message : String(e)}` };
    }
}

async function shapeObject(name: string, args: unknown, draft: unknown, result: unknown, deps: PayloadDeps): Promise<unknown> {
    if (!isObject(result) || result.error || !isObject(draft)) return result;
    const d = draft as Draft;
    if (name === 'app_query_measures' && Array.isArray(result.rows)) {
        const keys = measureKeysOf(result, args);
        const columns = Array.isArray(result.columns) ? result.columns.filter(isObject) : [];
        const kinds = { ...measureGroupKinds(d.dataModel, columns, keys), ...measureQueryKinds(d.dataModel, args) };
        const p = await aiDataPayload(inputOf(d, name, result.rows.filter(isObject), kinds, { keep: [...keys], shield: hasLayer(d.dataModel) }), deps);
        return withPayload(result, 'rows', p);
    }
    if ((name === 'app_upsert_dataset' || name === 'app_upsert_measure_dataset') && Array.isArray(result.preview)) return shapePreview(name, args, d, result, deps);
    return result;
}

/** A dataset's preview through aiDataPayload, under the dataset's own keys. */
async function shapePreview(name: string, args: unknown, d: Draft, result: Obj, deps: PayloadDeps): Promise<Obj> {
    const rows = (result.preview as unknown[]).filter(isObject);
    if (result.kind === 'measures') {
        const keys = measureKeysOf(result, args);
        const columns = Object.keys(rows[0] ?? {}).map((key) => ({ key }));
        const kinds = { ...measureGroupKinds(d.dataModel, columns, keys), ...measureQueryKinds(d.dataModel, args) };
        return withPayload(result, 'preview', await aiDataPayload(inputOf(d, name, rows, kinds, { keep: [...keys], shield: hasLayer(d.dataModel) }), deps));
    }
    const table = tableOf(d.dataModel, result.tableId);
    // A dataset answers under its own keys: the group and aggregate aliases of a personal field.
    const personal = table ? descriptorPersonalKinds(d.dataModel, table, isObject(args) ? args.descriptor : null) : {};
    return withPayload(result, 'preview', await aiDataPayload(inputOf(d, name, rows, personal, { optInIds: table ? optInIdsOf(d.dataModel, table) : [], shield: !!table && isLayerTable(table) }), deps));
}

/** The rows of a saved dataset over `table` as app_query_data answers them: its person keys masked. */
export async function datasetRowsForAi(draft: Draft, table: Obj, descriptor: unknown, rows: readonly Obj[], deps: PayloadDeps = realPayloadDeps()): Promise<Payload> {
    return aiDataPayload(inputOf(draft, 'app_query_data', rows, descriptorPersonalKinds(draft.dataModel, table, descriptor), { optInIds: optInIdsOf(draft.dataModel, table) }), deps);
}

/** The rows of one table as app_query_data answers them: masked, and capped on a raw table. */
export async function tableRowsForAi(draft: Draft, table: Obj, rows: readonly Obj[], deps: PayloadDeps = realPayloadDeps()): Promise<Payload> {
    const layer = isLayerTable(table);
    return aiDataPayload(inputOf(draft, 'app_query_data', rows, personalFieldsOf(draft.dataModel, table), {
        maxRows: layer ? aiRowCap() : null, optInIds: optInIdsOf(draft.dataModel, table), shield: layer,
    }), deps);
}
