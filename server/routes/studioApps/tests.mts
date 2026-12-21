/**
 * The tests of an app, for the Tests tab of the editor: a person lists, reads, writes, runs,
 * confirms and removes them without the AI and without MCP.
 *
 *   GET    /:id/tests                    the tests with status, revision and coverage (?kind, ?status)
 *   GET    /:id/tests/:testId            one test with its spec and revisions
 *   GET    /:id/tests/:testId/runs       retained rounds for one test, or its result in a round (owner)
 *   POST   /:id/tests                    write a test (insert, or a new revision of the same kind + target + name)
 *   PUT    /:id/tests/:testId            a new revision of one test (its spec, its intent)
 *   POST   /:id/tests/run                run the tests (the fast round, or `only` these); a run of
 *                                        every test (tier full) is kept as the check's round of the
 *                                        draft (appStudio/goLive/runAsRound.mts)
 *   POST   /:id/tests/:testId/confirm    confirm what the test is for (one sentence)
 *   DELETE /:id/tests/:testId            remove a test
 *   GET    /:id/tests/:testId/baseline   the approved and the proposed look of a screen test, as text
 *   POST   /:id/tests/:testId/baseline/approve   a person approves the proposed look as the baseline
 *   DELETE /:id/tests/:testId/baseline/proposal  a person turns the proposed look down
 *   GET    /:id/tests/data               the test data of a set (?set): every table with its rows, the
 *                                        personas, the roles a persona can have, the row limit
 *   PUT    /:id/tests/data               write rows of tables and/or the personas of a set
 *   POST   /:id/tests/data/propose       edge rows per table from the data model, not saved
 *
 * Who: the app's editors (canWriteStudioApp), builders included. A run happens in the app's test
 * twin, where nothing acts as the owner; on a server without one the module itself answers 403 to
 * anyone but the owner. Everyone else gets the 404 of an unknown app.
 * Thin: the rules are appTests/runTests.mts and appTests/testData.mts, the rows
 * stores/studioApp/tests.mts and stores/studioApp/testFixtures.mts.
 */

import { createRequire } from 'node:module';
import { getTestRun, listTestRuns } from '../../appStudio/appTests/roundHistory.mts';
import { TEST_KIND_NAMES } from '../../appStudio/appTests/kinds.mts';
import { MAX_FILTER, TEST_STATUSES } from '../../appStudio/appTests/testTypes.mts';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { TestDeps } from '../../appStudio/appTests/runTests.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
type SchemaParts = {
    z: typeof import('zod').z;
    worded: (message: string) => import('zod').ZodString;
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    queryOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, unknown>, subject?: string) => unknown;
    choice: (values: string[], message: string) => import('zod').ZodType;
    idList: (message: string, max?: number) => import('zod').ZodType;
};
const { z, worded, bodyOf, queryOf, closedObject, choice, idList } = nodeRequire('../../core/http/schemaParts') as SchemaParts;
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
type Tests = typeof import('../../appStudio/appTests/runTests.mts');
type TestData = typeof import('../../appStudio/appTests/testData.mts');
type Baselines = typeof import('../../appStudio/appTests/baselineApproval.mts');

const ID_TEXT = 'id is the app id.';
const TEST_ID_TEXT = 'testId is the id of a test of the app.';
const KINDS = [...TEST_KIND_NAMES];
const STATUSES = [...TEST_STATUSES, 'issues'];

const AppParams = closedObject({ id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT) }, 'An app address');
const TestParams = closedObject({
    id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT),
    testId: worded(TEST_ID_TEXT).min(1, TEST_ID_TEXT).max(80, TEST_ID_TEXT),
}, 'A test address');
const TestFilters = {
    kind: choice(KINDS, `kind is one of ${KINDS.join(', ')}.`).optional(),
    status: choice(STATUSES, `status is one of ${STATUSES.join(', ')}.`).optional(),
};
const ListQuery = queryOf(TestFilters, 'A test list');
const INTENT_TEXT = 'intent is one sentence of at most 300 characters.';
const SPEC_TEXT = 'spec is the test: { scope?, mock?, expect } of an action test, { values, mocks?, expect } of a component test, { input, expect } of a load test, { given, expect } of a recipe test, { as?, given?, query?, expect } of a measure test.';
const Revision = z.number().int().positive().max(2147483647).optional();
const RemoveQuery = queryOf({ expectRevision: worded('Use the current revision.').regex(/^[1-9][0-9]{0,9}$/).optional() }, 'Removing a test');
const HistoryQuery = queryOf({ roundId: worded('Use a saved test round id.').min(1).max(80).optional() }, 'Test history');
const WriteBody = bodyOf({
    expectRevision: z.number().int().nonnegative().max(2147483647).optional(),
    kind: choice(KINDS, `kind is one of ${KINDS.join(', ')}.`),
    // An action test names its action, a trigger test its trigger, a component test its code component.
    target: z.object({
        actionId: worded('target.actionId is the id of an action of the app.').max(80).optional(),
        triggerId: worded('target.triggerId is the id of a trigger of the app.').max(80).optional(),
        component: worded('target.component is the name of a code component of the app.').max(60).optional(),
        source: worded('target.source is the id of a source of the app.').max(80).optional(),
        table: worded('target.table is the key of a model table of the app.').max(80).optional(),
        measure: worded('target.measure is the key of a measure of the app.').max(80).optional(),
        screenId: worded('target.screenId is the id of a screen of the app.').max(80).optional(),
    }).strict(),
    name: worded('name is the test name (1-80 characters).').min(1).max(80),
    spec: z.record(z.string(), z.unknown(), { error: SPEC_TEXT }),
    intent: worded(INTENT_TEXT).max(300, INTENT_TEXT).nullish(),
    confirm: z.boolean({ error: 'confirm is true or false.' }).optional(),
}, 'A test');
const ReviseBody = bodyOf({
    expectRevision: Revision,
    spec: z.record(z.string(), z.unknown(), { error: SPEC_TEXT }),
    intent: worded(INTENT_TEXT).max(300, INTENT_TEXT).nullish(),
}, 'A test revision');
const RunBody = bodyOf({
    tier: choice(['fast', 'full'], 'tier is fast or full.').optional(),
    ...TestFilters,
    only: idList('only lists test ids or names.', MAX_FILTER).refine(ids => Array.isArray(ids) && ids.length > 0, 'Choose at least one test.').optional(),
    expectVersion: z.number().int().nonnegative().optional(),
    expectReleaseId: worded('expectReleaseId is the releaseId of the test list.').trim().min(1).max(200).optional(),
}, 'A test run');
const BaselineBody = bodyOf({ revision: z.number({ error: 'revision is the revision of the baseline you looked at.' }).int().min(0).max(1_000_000).optional() }, 'Approving a baseline');
const ConfirmBody = bodyOf({ expectRevision: Revision, intent: worded(INTENT_TEXT).min(1, INTENT_TEXT).max(300, INTENT_TEXT) }, 'Confirming a test');
const SET_TEXT = 'set is the name of a set of test data (letters, digits, - and _).';
const DataQuery = queryOf({ set: worded(SET_TEXT).min(1).max(40).optional() }, 'A set of test data');
const DataBody = bodyOf({
    set: worded(SET_TEXT).min(1).max(40).optional(),
    tables: z.record(z.string().max(80), z.array(z.record(z.string(), z.unknown())), { error: 'tables holds the rows per table.' }).optional(),
    personas: z.array(z.record(z.string(), z.unknown()), { error: 'personas is a list of personas.' }).max(50).optional(),
}, 'Test data');
const ProposeBody = bodyOf({
    tables: idList('tables lists table ids or names.', 50).optional(),
    rows: z.number({ error: 'rows is a whole number.' }).int().min(1).max(20).optional(),
}, 'Proposed test data');

export interface TestsRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    gateOwnedApp?: RequestHandler;
    tests?: () => Tests;
    testData?: () => TestData;
    baselines?: () => Baselines;
    testDeps?: () => TestDeps;
    userOf?: (req: Request) => string;
    /** Runs `run` (every test of the app) as the check's round of the draft: its verdict is kept for publishing. */
    asRound?: (appId: string, actorId: string, run: () => Promise<Obj>) => Promise<Obj>;
}

/** The default of `asRound`: the app as publishing reads it, through the check (goLive/gate.mts). */
async function asRoundDefault(appId: string, actorId: string, run: () => Promise<Obj>): Promise<Obj> {
    const store = nodeRequire('../../stores/studioAppStore') as { getStudioApp(id: string): Promise<(import('../../appStudio/goLive/gate.mts').GateApp & { definition?: unknown }) | null> };
    const app = await store.getStudioApp(appId);
    if (!app) return run();
    const { canonicalizeAppDefinition } = nodeRequire('../../appStudio/canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: unknown } };
    const { runAsRound } = nodeRequire('../../appStudio/goLive/runAsRound.mts') as typeof import('../../appStudio/goLive/runAsRound.mts');
    return runAsRound({ app, def: canonicalizeAppDefinition(app.definition).def, actorId }, run);
}

/**
 * A refusal of the test module, as the HTTP error a client sees. A refusal with a key carries it
 * and its values in `details`, so the Tests tab shows the sentence in the person's language.
 */
function answer(res: Response, out: Obj, okStatus = 200): void {
    if (typeof out.error === 'string') {
        const status = typeof out.status === 'number' ? out.status : 400;
        const details = typeof out.key === 'string' ? { key: out.key, values: out.values ?? {} } : undefined;
        const code = typeof out.code === 'string' && /^[a-z_]{1,40}$/.test(out.code) && status !== 404 ? out.code : (status === 404 ? 'not_found' : (status === 403 ? 'forbidden' : 'invalid_test'));
        throw new HttpError(status, code, out.error, details);
    }
    res.status(okStatus).json(out);
}

export function makeTestsRouter(deps: TestsRouteDeps = {}): Router {
    const router = express.Router();
    // Named as the gates themselves, so the access sweep and the route contract read them on each route.
    const requireAuth: RequestHandler = deps.requireAuth || (nodeRequire('../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const access = (): { requireManageApps: RequestHandler; gateOwnedApp: RequestHandler } => nodeRequire('./access');
    const requireManageApps: RequestHandler = deps.requireManageApps || access().requireManageApps;
    const gateOwnedApp: RequestHandler = deps.gateOwnedApp || access().gateOwnedApp;
    const tests = deps.tests || ((): Tests => nodeRequire('../../appStudio/appTests/runTests.mts') as Tests);
    const testData = deps.testData || ((): TestData => nodeRequire('../../appStudio/appTests/testData.mts') as TestData);
    const baselines = deps.baselines || ((): Baselines => nodeRequire('../../appStudio/appTests/baselineApproval.mts') as Baselines);
    const testDeps = deps.testDeps || ((): TestDeps => tests().defaultTestDeps());
    const userOf = deps.userOf || ((req: Request): string => (nodeRequire('../../core/http/sessionUser') as { sessionUser: (r: Request) => { id: string } }).sessionUser(req).id);
    const asRound = deps.asRound || asRoundDefault;

    /**
     * The test module's dependencies for this caller. A builder of the app (gateOwnedApp checked
     * that against the build rights) reads and writes its tests as themselves; the module's own
     * edit check only knows the owner.
     */
    function testDepsFor(res: Response): TestDeps {
        const d = testDeps();
        if (res.locals.buildRole !== 'builder') return d;
        const appId = String((res.locals.ownedApp as { id?: unknown } | undefined)?.id ?? '');
        return { ...d, run: { ...d.run, canWrite: (app: Parameters<TestDeps['run']['canWrite']>[0], userId: string) => app.id === appId || d.run.canWrite(app, userId) } };
    }

    router.get('/:id/tests', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, query: ListQuery }), async (req: Request, res: Response) => {
        answer(res, await tests().listTests({ appId: req.params.id, kind: req.query.kind, status: req.query.status }, userOf(req), testDepsFor(res)));
    });

    router.post('/:id/tests/run', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: RunBody }), async (req: Request, res: Response) => {
        const d = testDepsFor(res);
        const body = (req.body ?? {}) as Obj;
        const run = () => tests().runTests({ ...body, appId: req.params.id }, userOf(req), d);
        const entireDraft = body.tier === 'full' && !body.only && !body.kind && !body.status;
        // Every test of the app on the draft is the check's round: publishing then shows and reuses its result.
        answer(res, entireDraft ? await asRound(String(req.params.id), userOf(req), run) : await run());
    });

    // Before /:id/tests/:testId: `data` is no test id.
    router.get('/:id/tests/data', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, query: DataQuery }), async (req: Request, res: Response) => {
        answer(res, await testData().readTestData(String(req.params.id), userOf(req), req.query.set, testDepsFor(res)));
    });

    router.put('/:id/tests/data', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: DataBody }), async (req: Request, res: Response) => {
        answer(res, await testData().writeTestData(String(req.params.id), userOf(req), req.body as Obj, testDepsFor(res)));
    });

    router.post('/:id/tests/data/propose', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: ProposeBody }), async (req: Request, res: Response) => {
        answer(res, await testData().proposeTestData(String(req.params.id), userOf(req), req.body as Obj, testDepsFor(res)));
    });

    router.get('/:id/tests/:testId/runs', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams, query: HistoryQuery }), async (req: Request, res: Response) => {
        const ids = { appId: req.params.id, testId: req.params.testId };
        const target = testDepsFor(res);
        const roundId = req.query.roundId;
        answer(res, roundId ? await getTestRun({ ...ids, roundId }, userOf(req), target) : await listTestRuns({ ...ids, limit: 50 }, userOf(req), target));
    });

    router.get('/:id/tests/:testId', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams }), async (req: Request, res: Response) => {
        answer(res, await tests().readTest(String(req.params.id), String(req.params.testId), userOf(req), testDepsFor(res)));
    });

    router.post('/:id/tests', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: WriteBody }), async (req: Request, res: Response) => {
        const out = await tests().upsertTest({ ...(req.body as Obj), appId: req.params.id }, userOf(req), testDepsFor(res), 'person');
        answer(res, out, out.saved === 'created' ? 201 : 200);
    });

    router.put('/:id/tests/:testId', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams, body: ReviseBody }), async (req: Request, res: Response) => {
        const d = testDepsFor(res);
        const current = await tests().readTest(String(req.params.id), String(req.params.testId), userOf(req), d, false);
        if (typeof current.error === 'string') return answer(res, current);
        const t = current.test as Obj;
        const body = req.body as Obj;
        answer(res, await tests().upsertTest({
            appId: req.params.id, expectRevision: body.expectRevision ?? t.revision, kind: t.kind, target: t.target, name: t.name, spec: body.spec, ...(body.intent !== undefined ? { intent: body.intent } : {}),
        }, userOf(req), d, 'person', String(req.params.testId)));
    });

    router.post('/:id/tests/:testId/confirm', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams, body: ConfirmBody }), async (req: Request, res: Response) => {
        const body = req.body as Obj;
        answer(res, await tests().confirmTest(String(req.params.id), String(req.params.testId), body.expectRevision ? body : body.intent, userOf(req), testDepsFor(res)));
    });

    router.get('/:id/tests/:testId/baseline', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams }), async (req: Request, res: Response) => {
        answer(res, await baselines().readBaseline(String(req.params.id), String(req.params.testId), userOf(req), testDepsFor(res)));
    });

    router.post('/:id/tests/:testId/baseline/approve', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams, body: BaselineBody }), async (req: Request, res: Response) => {
        const revision = (req.body as { revision?: number }).revision;
        answer(res, await baselines().approveBaseline(String(req.params.id), String(req.params.testId), userOf(req), revision, testDepsFor(res)));
    });

    router.delete('/:id/tests/:testId/baseline/proposal', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams }), async (req: Request, res: Response) => {
        answer(res, await baselines().dropBaselineProposal(String(req.params.id), String(req.params.testId), userOf(req), testDepsFor(res)));
    });

    router.delete('/:id/tests/:testId', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams, query: RemoveQuery }), async (req: Request, res: Response) => {
        const expected = req.query.expectRevision ? Number(req.query.expectRevision) : undefined;
        answer(res, await tests().removeTest(String(req.params.id), String(req.params.testId), userOf(req), testDepsFor(res), expected));
    });

    return router;
}
