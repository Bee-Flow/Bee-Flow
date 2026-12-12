/**
 * The test data of an app (its rows per table and its personas, in sets) as an app part
 * (../appParts.mts): it travels with an export, an import, a template and a Solution, like the
 * tests do. It leaves who wrote it behind, and it is decided again on the way in: a set name, a
 * part and a table id of the right shape, rows that are objects, at most STUDIO_APP_TEST_FIXTURE_ROWS
 * rows of the installing server (the rest is left out, and said), and on install every part checked
 * against the app's data model and roles as it is there; a part that does not fit is left out, and
 * said. Test data is synthetic; what a person typed travels as they typed it.
 */

import { createRequire } from 'node:module';
import { checkRows, fixtureRowsMax, isObject, partBytesProblem } from '../goLive/fixtures.mts';
import type { Obj } from '../goLive/fixtures.mts';
import { checkPersonas } from '../goLive/personas.mts';
import { fixtureStore } from '../goLive/twinDeps.mts';

const nodeRequire = createRequire(import.meta.url);

export type TestDataItem = { set: string; part: 'rows' | 'personas'; table: string; data: Obj[] };

const SET_RE = /^[A-Za-z0-9_-]{1,40}$/;
const TABLE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_ITEMS = 500;

export async function captureTestData(appId: string): Promise<TestDataItem[]> {
    const parts = await fixtureStore().listFixtures(appId);
    return parts.map((p) => ({ set: p.setKey, part: p.part, table: p.tableId, data: p.data.filter(isObject) }));
}

/** The parts with every persona's group ids left out (they name groups of the organisation the app came from). */
export function withoutPersonaGroups(items: TestDataItem[]): TestDataItem[] {
    return items.map((it) => (it.part !== 'personas' ? it : { ...it, data: it.data.map((p) => {
        if (!('groups' in p)) return p;
        const { groups: _groups, ...rest } = p;
        return rest;
    }) }));
}

/** One part as a file carries it, or null when it is none. */
function itemOf(it: unknown): TestDataItem | null {
    if (!isObject(it) || typeof it.set !== 'string' || !SET_RE.test(it.set) || (it.part !== 'rows' && it.part !== 'personas') || !Array.isArray(it.data)) return null;
    const table = typeof it.table === 'string' ? it.table : '';
    if (it.part === 'rows' ? !TABLE_RE.test(table) : table !== '') return null;
    return { set: it.set, part: it.part, table, data: it.data.filter(isObject) };
}

/** What a file carries, decided again (pure). */
export function sanitizeTestData(raw: unknown): { items: TestDataItem[]; warnings: string[] } {
    const list = Array.isArray(raw) ? raw.slice(0, MAX_ITEMS) : [];
    const warnings: string[] = [];
    const items: TestDataItem[] = [];
    let rows = 0;
    const max = fixtureRowsMax();
    for (const raw1 of list) {
        const it = itemOf(raw1);
        if (!it) continue;
        let data = it.data;
        if (it.part === 'rows' && max && rows + data.length > max) {
            data = data.slice(0, Math.max(0, max - rows));
            warnings.push(`Test data above ${max} rows (STUDIO_APP_TEST_FIXTURE_ROWS) was left out.`);
        }
        if (it.part === 'rows') rows += data.length;
        if (data.length) items.push({ ...it, data });
    }
    const dropped = (Array.isArray(raw) ? raw.length : 0) - items.length;
    if (dropped > 0 && !warnings.length) warnings.push(`${dropped} part(s) of the test data were not understood and are left out.`);
    return { items, warnings };
}

type Model = { model?: unknown } | null;

/** Into a freshly created (or upgraded) app, checked against its data model and roles there. */
export async function installTestData(appId: string, items: TestDataItem[], userId: string, definition: unknown): Promise<{ added: number; warnings: string[] }> {
    const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<{ id: string; userId: string } | null> }).getStudioApp(appId);
    if (!app) return { added: 0, warnings: [] };
    const model = (await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<Model> }).getDataModel(app.id, app.userId))?.model ?? {};
    const store = fixtureStore();
    const warnings: string[] = [];
    let added = 0;
    for (const it of items) {
        const checked = it.part === 'rows' ? checkRows(model, it.table, it.data) : checkPersonas(it.data, definition, model);
        if ('error' in checked) { warnings.push(`Test data was left out: ${checked.error}`); continue; }
        const data = 'rows' in checked ? checked.rows : checked.personas;
        const big = 'table' in checked ? partBytesProblem(checked.table.name, data) : null;
        if (big) { warnings.push(`Test data was left out: ${big.error}`); continue; }
        // The rows already in the app count too, under the same lock as a save in the Tests view.
        const ref = { setKey: it.set, part: it.part, tableId: it.part === 'rows' && 'table' in checked ? checked.table.id : '' };
        const written = await store.putPartsCapped(app.id, [{ ref, data }], userId, fixtureRowsMax());
        if ('over' in written) { warnings.push(`Test data above ${fixtureRowsMax()} rows (STUDIO_APP_TEST_FIXTURE_ROWS) was left out.`); continue; }
        added += 1;
    }
    return { added, warnings };
}
