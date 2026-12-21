/** The editor catalog and the shorter, paged list for tool clients use the same visibility and status rules. */
import { isLayerTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { isObject } from '../mcpRunActionPolicy.mts';
import { tablesOf, DERIVED_TYPES } from '../goLive/fixtures.mts';
import { readTriggers } from '../triggers/triggerSpec.mts';
import { publicTargets } from './kinds/public.mts';
import { tableCheckLines } from '../goLive/tableChecks.mts';
import { triggerFindings } from '../triggers/triggerFindings.mts';
import { TEST_KIND_NAMES } from './kinds.mts';
import { actionsForForm } from './kinds/action.mts';
import { componentsForForm } from './kinds/component.mts';
import { dataCoverageOf, dataForForm, ownerOnlyRefusal } from './kinds/dataForm.mts';
import { personasForForm, screensForForm } from './kinds/screen.mts';
import { MAX_FILTER, readListArgs, selectTests } from './selection.mts';
import { actionCoverageOf, testSummary } from './testSummary.mts';
import { loadTestTarget } from './testRelease.mts';
import type { Obj, TestDeps } from './testTypes.mts';

function concise(t: Obj): Obj {
    const { id, kind, name, target, status, revision, coverage, lastRunId, previousStatus } = t;
    return { id, kind, name, target, status, revision, coverage, lastRunId, lastRoundId: t.lastRoundId, ...(previousStatus ? { stale: true, previousStatus } : {}) };
}

/** Enough metadata to choose test inputs, without visiting a table or reading its rows. */
function scenarioTargets(def: Obj, model: unknown) {
    const appTables = isObject(model) && Array.isArray(model.tables) ? model.tables.filter(t => !isLayerTable(t)) : [];
    const tables = tablesOf({ tables: appTables }).map(({ id, key, name, fields }) => ({
        id, key, name,
        fields: fields.filter(f => typeof f.key === 'string' && !DERIVED_TYPES.includes(String(f.type)))
            .map(f => ({ key: f.key, name: f.name || f.key })),
    }));
    const triggers = readTriggers(def).filter(t => t.kind === 'record' && tables.some(table => table.id === t.tableId)).map(t => ({
        id: t.id, actionId: t.actionId, tableId: t.tableId, on: t.on, enabled: t.enabled !== false,
    }));
    return { tables, triggers, public: publicTargets(def) };
}

export async function listSavedTests(args: Obj, userId: string, deps: TestDeps): Promise<Obj> {
    const r = readListArgs(args);
    if ('error' in r) return r;
    const target = await loadTestTarget(deps, r.appId, userId);
    if ('error' in target) return target;
    const { app, def, model, releaseId } = target;
    const all = await deps.store().listTests(app.id);
    // Load and recipe tests can contain raw rows. Only the owner sees them, even in aggregate counts.
    const visible = all.filter(t => !ownerOnlyRefusal(t.kind, app, userId));
    const { list } = selectTests(visible, { ...r, tier: 'full' }, releaseId);
    const head = { ok: true, releaseId, definitionVersion: app.definitionVersion, kinds: TEST_KIND_NAMES };
    if (r.compact) {
        const offset = r.offset ?? 0;
        const tests = list.slice(offset, offset + MAX_FILTER).map(t => concise(testSummary(t, def, releaseId)));
        const end = offset + tests.length;
        return { ...head, total: list.length, tests, nextOffset: end < list.length ? end : null };
    }
    return {
        ...head, tests: list.map(t => testSummary(t, def, releaseId)),
        coverage: { actions: actionCoverageOf(def, visible), data: dataCoverageOf(model, visible, app, userId) },
        scenarios: scenarioTargets(def, model),
        actions: actionsForForm(def), components: componentsForForm(def, model),
        data: dataForForm(model, app, userId), screens: screensForForm(def), personas: await personasForForm(app.id),
        triggerFindings: triggerFindings(def, model), checks: await tableCheckLines(app, model),
    };
}
