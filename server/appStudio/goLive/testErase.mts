/**
 * Erasing a person from what the app's tests keep. Test data is synthetic, but a person can type a
 * real value into it, into a test (its `given` rows, a scope value, an expectation), and a run
 * writes the values it saw into the test's report and the run log. When a person is erased by
 * their value (warehouse/warehouseService.mts eraseFromTable with a subject, through the
 * `eraseSubject` of the erase register, warehouse/erase.mts), that value leaves all of it:
 *
 *   test data      the rows of the erased table whose subject fields hold the value go; the value
 *                  anywhere else in the test data (another table, a persona's attributes) becomes
 *                  "[erased]"
 *   tests          the spec of every test of the app and every kept revision of it
 *   reports        the kept reports of the check before publication
 *   run log        the runs of the app's tests (origin 'test') and their steps
 *   baselines      the baseline of a screen test (its approved look and the one that waits, as text)
 *                  whose text holds the value is removed: the screen is approved again by a person
 *   test twin      dropped with its seed copies; the next run seeds it again from what is left
 *
 * The value is compared as the warehouse compares it (erase.mts subjectMatch): trimmed, and an
 * e-mail address (a value with "@") without regard to case. A text that holds the value keeps the
 * rest of its words. Rows typed into test data carry no source key, so an erase by key has nothing
 * to find here.
 */

import { createRequire } from 'node:module';
import { registerCopy } from '../warehouse/erase.mts';
import type { TestFixtureStore } from '../../stores/studioApp/testFixtures.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type Subject = { value: string; fields: readonly string[] };
type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }> };

export const ERASED = '[erased]';

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const caseless = (value: string): boolean => value.includes('@');

/** True when a cell holds the value as a whole (the warehouse's comparison). */
export function sameValue(cell: unknown, value: string): boolean {
    if (cell === null || cell === undefined || typeof cell === 'object') return false;
    const a = String(cell).trim();
    const b = value.trim();
    return caseless(b) ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** The text with every occurrence of the value replaced; plain string search, no pattern. */
function withoutValue(text: string, value: string): string {
    const needle = value.trim();
    if (!needle) return text;
    const hay = caseless(needle) ? text.toLowerCase() : text;
    const find = caseless(needle) ? needle.toLowerCase() : needle;
    let out = '';
    let from = 0;
    for (let at = hay.indexOf(find); at >= 0; at = hay.indexOf(find, from)) {
        out += text.slice(from, at) + ERASED;
        from = at + find.length;
    }
    return from === 0 ? text : out + text.slice(from);
}

/** A JSON value with the person's value taken out of every string and number in it. */
export function scrub(v: unknown, value: string): unknown {
    if (typeof v === 'string') return withoutValue(v, value);
    if (typeof v === 'number') return sameValue(v, value) ? ERASED : v;
    if (Array.isArray(v)) return v.map((x) => scrub(x, value));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x, value)]));
    return v;
}

const changed = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);

/**
 * The test data without the person: rows of `tableId` whose subject fields hold the value go, and
 * the value elsewhere in the test data is scrubbed. Answers the rows removed.
 */
export async function eraseFromTestData(store: TestFixtureStore, appId: string, tableId: string, subject: Subject): Promise<number> {
    let removed = 0;
    for (const part of await store.listFixtures(appId)) {
        const hit = (row: unknown): boolean => part.part === 'rows' && part.tableId === tableId && isObject(row) && subject.fields.some((f) => sameValue(row[f], subject.value));
        const kept = part.data.filter((row) => !hit(row));
        const next = scrub(kept, subject.value) as unknown[];
        if (kept.length === part.data.length && !changed(next, part.data)) continue;
        removed += part.data.length - kept.length;
        await store.putPart(appId, { setKey: part.setKey, part: part.part, tableId: part.tableId }, next as Obj[], null);
    }
    return removed;
}

/**
 * A place the app's tests keep values: its table, the columns that name a row, the columns that
 * hold values (`text`: plain text, the others JSONB), and the condition that picks the app's rows
 * ($1 is the app id).
 */
type Place = { table: string; keys: readonly string[]; columns: readonly string[]; text?: readonly string[]; where: string };

const RUN_OF_TEST = `app_id = $1 AND origin = 'test'`;
const PLACES: readonly Place[] = [
    { table: 'studio_app_tests', keys: ['id'], columns: ['spec'], where: 'app_id = $1' },
    { table: 'studio_app_test_revisions', keys: ['id'], columns: ['spec'], where: 'app_id = $1' },
    { table: 'studio_app_test_runs', keys: ['app_id', 'round_id', 'test_id'], columns: ['detail'], where: 'app_id = $1' },
    { table: 'studio_app_golive_reports', keys: ['id'], columns: ['report'], where: 'app_id = $1' },
    { table: 'studio_app_action_runs', keys: ['id'], columns: ['result', 'vars', 'effects', 'error_step', 'progress', 'error'], text: ['error'], where: RUN_OF_TEST },
    { table: 'studio_app_action_run_steps', keys: ['run_id', 'seq'], columns: ['trace', 'error'], text: ['error'], where: `run_id IN (SELECT id FROM studio_app_action_runs WHERE ${RUN_OF_TEST})` },
];

/** The SET clause and its values for the columns of a row that held the value; empty when none did. */
function changesOf(place: Place, row: Obj, value: string): { sets: string[]; values: unknown[] } {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const col of place.columns) {
        const next = scrub(row[col], value);
        if (!changed(next, row[col])) continue;
        const text = place.text?.includes(col) === true;
        values.push(text || next === null || next === undefined ? (next ?? null) : JSON.stringify(next));
        sets.push(`${col} = $${values.length}${text ? '' : '::jsonb'}`);
    }
    return { sets, values };
}

/** Every row of one place, scrubbed and written back where it changed; answers the rows changed. */
async function scrubPlace(client: Client, place: Place, appId: string, value: string): Promise<number> {
    let n = 0;
    const { rows } = await client.query(`SELECT ${[...place.keys, ...place.columns].join(', ')} FROM ${place.table} WHERE ${place.where}`, [appId]);
    for (const row of rows) {
        const { sets, values } = changesOf(place, row, value);
        if (!sets.length) continue;
        const match = place.keys.map((k) => { values.push(row[k]); return `${k} = $${values.length}`; });
        await client.query(`UPDATE ${place.table} SET ${sets.join(', ')} WHERE ${match.join(' AND ')}`, values);
        n += 1;
    }
    return n;
}

/** The value out of the app's tests and their revisions, its kept reports and the run log of its tests. */
export async function scrubKeptTests(client: Client, appId: string, value: string): Promise<number> {
    let n = 0;
    for (const place of PLACES) n += await scrubPlace(client, place, appId, value);
    return n;
}

type Db = { withTransaction: <T>(fn: (client: Client) => Promise<T>) => Promise<T> };
type Ports = { store: () => TestFixtureStore; db: () => Db; dropTwin: (appId: string) => Promise<unknown>; dropBaselines: (appId: string, value: string) => Promise<number> };

const realPorts: Ports = {
    store: () => (nodeRequire('./twinDeps.mts') as { fixtureStore: () => TestFixtureStore }).fixtureStore(),
    db: () => nodeRequire('../../db') as Db,
    dropTwin: (appId) => (nodeRequire('./twin.mts') as { dropTwin: (id: string) => Promise<boolean> }).dropTwin(appId),
    dropBaselines: (appId, value) => (nodeRequire('../appTests/baselines.mts') as typeof import('../appTests/baselines.mts')).baselineStore().eraseValue(appId, value),
};
let ports: Ports = realPorts;

/** Replace the store, the database and the twin's drop (a test); null puts the real ones back. */
export function setTestErasePorts(next: Partial<Ports> | null): void {
    ports = next ? { ...realPorts, ...next } : realPorts;
}

/** The person's value out of everything the app's tests keep (see the header); answers how many places changed. */
export async function eraseSubjectFromTests(appId: string, tableId: string, subject: Subject): Promise<number> {
    if (!appId || !subject.value.trim()) return 0;
    const rows = await eraseFromTestData(ports.store(), appId, tableId, subject);
    const kept = await ports.db().withTransaction((client) => scrubKeptTests(client, appId, subject.value));
    const looks = await ports.dropBaselines(appId, subject.value);
    await ports.dropTwin(appId).catch(() => {});
    return rows + kept + looks;
}

registerCopy({
    name: 'test_data', owner: 'app tests (test data, tests, their reports and runs, test twin)', where: 'core', personal: true,
    // Typed rows carry no source key: an erase by key finds nothing in the test data.
    eraseKeys: async () => 0,
    eraseSubject: async (_run, { appId, tableId, value, fields }) => (appId ? eraseSubjectFromTests(appId, tableId, { value, fields }) : 0),
    retention: { reason: 'Kept while the app is: a person writes and removes test data and tests in the Tests view; they go with the app.' },
});
