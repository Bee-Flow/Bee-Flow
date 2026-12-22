/** Preview or replace the synthetic rows supplied by one saved action test. */
import { isDeepStrictEqual } from 'node:util';
import { checkRows, findTable, isObject, partBytesProblem, readRef } from '../goLive/fixtures.mts';
import { defaultTestDeps } from './runTests.mts';
import { editableApp } from './testRelease.mts';
import { maxSpecBytes, readGiven } from './testSpec.mts';
import type { Obj, TestDeps } from './testTypes.mts';

const ARGS = new Set(['appId', 'testId', 'expectRevision', 'given', 'dryRun']);
const conflict = () => ({ error: 'The saved action test changed. Refresh its revision before repairing the test data.', status: 409 });

function rowCount(given: Obj): number {
    return Object.values(given).reduce<number>((count, rows) => count + (Array.isArray(rows) ? rows.length : 0), 0);
}

function checkGiven(model: unknown, given: Record<string, Obj[]>): Obj | null {
    const seen = new Set<string>();
    for (const [table, rows] of Object.entries(given)) {
        const checked = checkRows(model, table, rows);
        if ('error' in checked || seen.has(checked.table.id)) {
            return { error: 'The given rows must name distinct model tables and use their supported fixture fields.' };
        }
        seen.add(checked.table.id);
        if (checked.rows.some((row, i) => Object.keys(row).length !== Object.keys(rows[i]).length)) {
            return { error: 'Name each fixture field once, using its key or id.' };
        }
        if (partBytesProblem(checked.table.id, rows)) {
            return { error: 'The given rows exceed the fixture size limit for one table.', status: 413 };
        }
        for (const field of checked.table.fields) {
            if (field.type !== 'relation' || typeof field.key !== 'string') continue;
            const key = field.key;
            for (const row of checked.rows) {
                if (row[key] == null || row[key] === '') continue;
                // A reference can point into the shared synthetic seed. Only the twin knows its row names.
                const ref = readRef(row[key]);
                if (!ref || !findTable(model, ref.table)) return { error: 'A given relation must use a $ref to a synthetic row of a known table.' };
            }
        }
    }
    return null;
}

function tableChanges(model: unknown, before: Obj, given: Record<string, Obj[]>) {
    const changedTables = new Set<string>();
    let removedUnmappedTables = 0;
    for (const ref of new Set([...Object.keys(before), ...Object.keys(given)])) {
        if (isDeepStrictEqual(before[ref], given[ref])) continue;
        const table = findTable(model, ref);
        if (table) changedTables.add(table.id);
        else removedUnmappedTables += 1;
    }
    return { changedTables: [...changedTables].sort(), removedUnmappedTables };
}

type Replacement = {
    appId: string; testId: string; expectRevision: number; given: Record<string, Obj[]>; dryRun: boolean;
};

const exactId = (id: unknown): id is string => typeof id === 'string' && !!id && id === id.trim();

function readReplacement(args: unknown): Replacement | { error: string } {
    const a = isObject(args) ? args : {};
    if (Object.keys(a).some(key => !ARGS.has(key))) return { error: 'Repair accepts only appId, testId, expectRevision, given and dryRun.' };
    const { appId, testId, expectRevision } = a;
    if (!exactId(appId) || !exactId(testId)) return { error: 'Repair needs an exact appId and testId.' };
    if (typeof expectRevision !== 'number' || !Number.isInteger(expectRevision) || expectRevision < 1 || expectRevision > 2_147_483_647) {
        return { error: 'expectRevision must be the saved test revision as a positive integer.' };
    }
    if (a.dryRun !== undefined && typeof a.dryRun !== 'boolean') return { error: 'dryRun must be a boolean.' };
    if (!isObject(a.given)) return { error: 'Give the full synthetic rows by table in given, or an empty object to clear them.' };
    const checked = readGiven(a.given);
    if ('error' in checked) return checked;
    return { appId, testId, expectRevision, given: checked.given ?? {}, dryRun: a.dryRun !== false };
}

function checkSize(spec: Obj, given: Obj): Obj | null {
    const { given: _old, ...rest } = spec;
    try {
        const size = Buffer.byteLength(JSON.stringify(Object.keys(given).length ? { ...rest, given } : rest));
        return size > maxSpecBytes() ? { error: 'The repaired test exceeds the saved test size limit.', status: 413 } : null;
    } catch {
        return { error: 'The given rows must contain JSON values.' };
    }
}

/** Only schema metadata is needed. Never open the live record store or the test twin. */
async function prepareReplacement(input: Replacement, spec: Obj, userId: string, deps: TestDeps) {
    const { appId, given } = input;
    const sizeError = checkSize(spec, given);
    if (sizeError) return { refusal: sizeError };
    let model: unknown;
    try {
        model = (await deps.run.getDataModel(appId, userId) as { model?: unknown } | null)?.model;
    } catch {
        return { refusal: { error: 'The app data model could not be checked. Try again.', status: 503 } };
    }
    const invalid = checkGiven(model, given);
    if (invalid) return { refusal: invalid };
    const before = isObject(spec.given) ? spec.given : {};
    const changes = tableChanges(model, before, given);
    const changed = !isDeepStrictEqual(spec.given ?? {}, given);
    const counts = { beforeRows: rowCount(before), afterRows: rowCount(given) };
    return { changed, counts, changes };
}

export async function repairTestData(args: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const input = readReplacement(args);
    if ('error' in input) return input;
    const { appId, testId, expectRevision, given, dryRun } = input;
    const app = await editableApp(deps, appId, userId);
    if ('error' in app || app.id !== appId) return { error: 'App not found, or this user cannot edit it.', status: 404 };
    if (app.userId !== userId) return { error: 'Only the app owner may repair a saved action test’s data.', status: 403 };
    const store = deps.store();
    const saved = await store.getTest(app.id, testId);
    if (!saved || saved.kind !== 'action') return { error: 'Saved action test not found.', status: 404 };
    if (saved.revision !== expectRevision) return conflict();

    const prepared = await prepareReplacement(input, saved.spec, userId, deps);
    if (prepared.refusal) return prepared.refusal;
    const { changed, counts, changes } = prepared;
    const report = { ok: true, dryRun, changed, ...counts, ...changes };
    if (dryRun || !changed) return { ...report, revision: saved.revision };

    let revision: number | null;
    try {
        revision = await store.repairTestData(app.id, saved, given, userId);
    } catch {
        return { error: 'The repair could not be saved. Check the saved test revision before retrying.', status: 503 };
    }
    if (revision === null) return conflict();
    await deps.audit('studio_app_test_data_repaired', {
        revision, ...counts, changedTableCount: changes.changedTables.length + changes.removedUnmappedTables,
    }, app, userId);
    return { ...report, revision };
}
