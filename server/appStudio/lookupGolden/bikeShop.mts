/**
 * The golden set's table: a neutral bike shop price list of about 500 generated rows,
 * the brands its items point at, in an in-memory SQLite engine, read through the same
 * lookup target an App Studio AI step gets (every column, every row: the owner).
 *
 *   bikeShopRows()          the generated rows, the same on every run (a fixed seed)
 *   openBikeShop()          { engine, model, target, rows, close }
 *
 * The rows hold what makes a lookup hard on a real price list: a description written
 * by the supplier (abbreviations, mixed case), a frame size taken out of that text and
 * so missing where the text has none, a relation to a brand row, a unit and a currency.
 */

import { createRequire } from 'node:module';
import type { LookupTarget, Row } from '../../core/dataEngine/tableLookup.mts';

const nodeRequire = createRequire(import.meta.url);

type Engine = { dialect: 'sqlite'; exec(sql: string): Promise<unknown>; query(sql: string, params: unknown[]): Promise<{ rows: Row[] }>; close(): Promise<void> };
export type BikeRow = {
    id: string; code: string; description: string; brand: string; category: string; frame_cm: number | null;
    color: string; price: number; stock: number; weight_kg: number;
};
export type Brand = { id: string; name: string; country: string };

export const BRANDS: readonly Brand[] = Object.freeze([
    { id: 'br_torvel', name: 'TORVEL', country: 'Netherlands' },
    { id: 'br_vantro', name: 'VANTRO', country: 'Germany' },
    { id: 'br_merlok', name: 'MERLOK', country: 'Belgium' },
]);
export const CATEGORIES = Object.freeze(['city', 'trekking', 'mountain', 'race', 'kids', 'e-bike']);
export const ROW_COUNT = 500;

const MODELS: Record<string, readonly string[]> = {
    city: ['Urban 7', 'Canal 3', 'Commute 8'], trekking: ['Tour 24', 'Trail 27'], mountain: ['Ridge 29', 'Rock 27.5'],
    race: ['Aero', 'Sprint', 'Climb'], kids: ['Pup 16', 'Pup 20', 'Pup 24'], 'e-bike': ['Volt 500', 'Volt 625'],
};
const BASE_PRICE: Record<string, number> = { city: 549, trekking: 849, mountain: 1199, race: 1899, kids: 249, 'e-bike': 2499 };
const BASE_WEIGHT: Record<string, number> = { city: 17, trekking: 16, mountain: 14, race: 8, kids: 9, 'e-bike': 24 };
const FRAMES: Record<string, readonly number[]> = {
    city: [50, 53, 56, 59], trekking: [49, 53, 57, 61], mountain: [42, 46, 50], race: [52, 54, 56, 58], kids: [], 'e-bike': [50, 54, 58],
};
const CODE_PART: Record<string, string> = { city: 'CTY', trekking: 'TRK', mountain: 'MTB', race: 'RCE', kids: 'KID', 'e-bike': 'EBK' };
const COLORS = Object.freeze(['Matte Black', 'Racing Red', 'Ocean Blue', 'Silver', 'Forest Green', 'Pearl White']);
const MATERIALS: Record<string, readonly string[]> = { race: ['carbon', 'alu'], mountain: ['alu', 'carbon'] };

export const BRANDS_TABLE = {
    id: 'tbl_brands_g', key: 'brands', name: 'Brands',
    fields: [
        { id: 'fld_g_bname', key: 'name', type: 'text', unique: true },
        { id: 'fld_g_country', key: 'country', type: 'text' },
    ],
};
export const PRICE_LIST = {
    id: 'tbl_prices_g', key: 'price_list', name: 'Price list', description: 'Every bike the shop sells, one row per item.',
    fields: [
        { id: 'fld_g_code', key: 'code', type: 'text', unique: true, description: 'The item code: brand, category and a number.' },
        { id: 'fld_g_desc', key: 'description', type: 'text', fulltext: true, description: 'The supplier\'s line of text, abbreviated and in capitals.' },
        { id: 'fld_g_brand', key: 'brand', type: 'relation', relation: { table: 'tbl_brands_g', displayField: 'name' } },
        { id: 'fld_g_cat', key: 'category', type: 'select', options: [...CATEGORIES] },
        { id: 'fld_g_frame', key: 'frame_cm', type: 'number', display: { unit: 'cm' } },
        { id: 'fld_g_color', key: 'color', type: 'text' },
        { id: 'fld_g_price', key: 'price', type: 'number', display: { currency: 'EUR' } },
        { id: 'fld_g_stock', key: 'stock', type: 'number', subtype: 'integer', description: 'Items in the shop now.' },
        { id: 'fld_g_weight', key: 'weight_kg', type: 'number', display: { unit: 'kg' }, description: 'Weight without pedals.' },
    ],
    derive: [{ id: 'dr_frame01', kind: 'regex', target: 'frame_cm', from: 'description', patterns: ['FR(\\d{2})'] }],
};

/** A small fixed-seed generator (a linear congruential one): the same rows on every run. */
function seeded(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 0x1_0000_0000;
    };
}

const pick = <T,>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)];

function oneRow(i: number, rnd: () => number): BikeRow {
    const brand = BRANDS[i % BRANDS.length];
    const category = CATEGORIES[Math.floor(i / 3) % CATEGORIES.length];
    const model = pick(rnd, MODELS[category]);
    const frames = FRAMES[category];
    // One in ten supplier lines leaves the frame size out: the derived column is empty there.
    const frame = frames.length && i % 10 !== 7 ? pick(rnd, frames) : null;
    const color = pick(rnd, COLORS);
    const material = MATERIALS[category] ? pick(rnd, MATERIALS[category]) : 'alu';
    const price = BASE_PRICE[category] + (i % 3) * 50 + Math.floor(rnd() * 20) * 10 + (material === 'carbon' ? 600 : 0);
    const weight = Math.round((BASE_WEIGHT[category] + rnd() * 3 - (material === 'carbon' ? 1.5 : 0)) * 10) / 10;
    const code = `${brand.name.slice(0, 2)}-${CODE_PART[category]}-${String(i + 1).padStart(4, '0')}`;
    const parts = [brand.name, model.toUpperCase(), material.toUpperCase(), frame ? `FR${frame}` : 'ONE SIZE', color.toUpperCase()];
    return {
        id: `it${String(i + 1).padStart(4, '0')}`, code, description: parts.join(' '), brand: brand.id, category,
        frame_cm: frame, color, price, stock: Math.floor(rnd() * 13) % 12, weight_kg: weight,
    };
}

export function bikeShopRows(count = ROW_COUNT): BikeRow[] {
    const rnd = seeded(20261208);
    return Array.from({ length: count }, (_, i) => oneRow(i, rnd));
}

function sqliteEngine(): Engine {
    const Database = nodeRequire('better-sqlite3') as new (path: string) => {
        exec(sql: string): void; prepare(sql: string): { reader: boolean; run(...p: unknown[]): void; all(...p: unknown[]): Row[] }; close(): void;
    };
    const db = new Database(':memory:');
    return {
        dialect: 'sqlite',
        exec: async (sql) => db.exec(sql),
        query: async (sql, params) => {
            const stmt = db.prepare(sql);
            if (!stmt.reader) { stmt.run(...params); return { rows: [] }; }
            return { rows: stmt.all(...params) };
        },
        close: async () => { db.close(); },
    };
}

async function seed(engine: Engine, rows: BikeRow[]): Promise<void> {
    const { ddlForTable } = nodeRequire('../../core/dataEngine/dataModel/ddl') as { ddlForTable(t: unknown, o: Obj): string };
    const { fulltextCreateDdl } = nodeRequire('../../core/dataEngine/dataModel/fulltext.mts') as { fulltextCreateDdl(o: Obj): string[] };
    const { compileInsert } = nodeRequire('../../core/dataEngine/queryCompiler') as { compileInsert(t: unknown, v: Obj, o: Obj): { sql: string; params: unknown[] } };
    for (const t of [BRANDS_TABLE, PRICE_LIST]) await engine.exec(ddlForTable(t, { dialect: 'sqlite' }));
    const desc = PRICE_LIST.fields[1];
    for (const s of fulltextCreateDdl({ tableId: PRICE_LIST.id, tableKey: PRICE_LIST.key, fieldId: desc.id, fieldKey: desc.key, dialect: 'sqlite' })) await engine.exec(s);
    const ins = async (table: unknown, values: Obj, id: string) => {
        const c = compileInsert(table, values, { createdBy: 'owner', orgId: 'org', dialect: 'sqlite', id });
        await engine.query(c.sql, c.params);
    };
    for (const b of BRANDS) await ins(BRANDS_TABLE, { name: b.name, country: b.country }, b.id);
    for (const { id, ...values } of rows) await ins(PRICE_LIST, values, id);
}
type Obj = Record<string, unknown>;

/** The target an AI step's lookup_table reads the price list through, as the table's owner. */
export function bikeShopTarget(engine: Engine): LookupTarget {
    const all = { where: '1=1', params: [] };
    return {
        table: { id: PRICE_LIST.id, name: PRICE_LIST.name },
        tableMeta: PRICE_LIST,
        accessFilter: all,
        dialect: 'sqlite',
        columns: PRICE_LIST.fields.map((f) => f.key),
        query: (sql: string, params: unknown[]) => engine.query(sql, params),
        related: { brand: { tableMeta: BRANDS_TABLE, accessFilter: all, name: BRANDS_TABLE.name } },
        derived: { frame_cm: { kind: 'regex', from: 'description' } },
    } as unknown as LookupTarget;
}

export async function openBikeShop(count = ROW_COUNT): Promise<{
    engine: Engine; model: { tables: unknown[] }; target: LookupTarget; rows: BikeRow[]; close(): Promise<void>;
}> {
    const engine = sqliteEngine();
    const rows = bikeShopRows(count);
    await seed(engine, rows);
    return { engine, model: { tables: [BRANDS_TABLE, PRICE_LIST] }, target: bikeShopTarget(engine), rows, close: () => engine.close() };
}
