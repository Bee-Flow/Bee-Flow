/**
 * The tests of an app, for the Tests tab of the editor: a person lists, reads, writes, runs,
 * confirms and removes them without the AI and without MCP.
 *
 *   GET    /:id/tests                    the tests with status, revision and coverage (?kind, ?status)
 *   GET    /:id/tests/:testId            one test with its spec and revisions
 *   POST   /:id/tests                    write a test (insert, or a new revision of the same kind + target + name)
 *   PUT    /:id/tests/:testId            a new revision of one test (its spec, its intent)
 *   POST   /:id/tests/run                run the tests (the fast round, or `only` these), owner only;
 *                                        a run of every test (tier full) is kept as the check's
 *                                        round of the draft (appStudio/goLive/runAsRound.mts)
 *   POST   /:id/tests/:testId/confirm    confirm what the test is for (one sentence)
 *   DELETE /:id/tests/:testId            remove a test
 *
 * Who: the app's editors (canWriteStudioApp); running acts as the owner (a run would use the
 * owner's connectors), so only the owner runs. Everyone else gets the 404 of an unknown app.
 * Thin: the rules are appTests/runTests.mts, the rows stores/studioApp/tests.mts.
 */

import { createRequire } from 'node:module';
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

const ID_TEXT = 'id is the app id.';
const TEST_ID_TEXT = 'testId is the id of a test of the app.';
const KINDS = ['action'];
const STATUSES = ['passed', 'failed', 'error', 'infra', 'not_run'];

const AppParams = closedObject({ id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT) }, 'An app address');
const TestParams = closedObject({
    id: worded(ID_TEXT).min(1, ID_TEXT).max(200, ID_TEXT),
    testId: worded(TEST_ID_TEXT).min(1, TEST_ID_TEXT).max(80, TEST_ID_TEXT),
}, 'A test address');
const ListQuery = queryOf({
    kind: choice(KINDS, 'kind is action.').optional(),
    status: choice(STATUSES, `status is one of ${STATUSES.join(', ')}.`).optional(),
}, 'A test list');
const INTENT_TEXT = 'intent is one sentence of at most 300 characters.';
const SPEC_TEXT = 'spec is the test: { scope?, mock?, expect }.';
const WriteBody = bodyOf({
    kind: choice(KINDS, 'kind is action.'),
    target: z.object({ actionId: worded('target.actionId is the id of an action of the app.').max(80) }).strict(),
    name: worded('name is the test name (1-80 characters).').min(1).max(80),
    spec: z.record(z.string(), z.unknown(), { error: SPEC_TEXT }),
    intent: worded(INTENT_TEXT).max(300, INTENT_TEXT).nullish(),
    confirm: z.boolean({ error: 'confirm is true or false.' }).optional(),
}, 'A test');
const ReviseBody = bodyOf({
    spec: z.record(z.string(), z.unknown(), { error: SPEC_TEXT }),
    intent: worded(INTENT_TEXT).max(300, INTENT_TEXT).nullish(),
}, 'A test revision');
const RunBody = bodyOf({
    tier: choice(['fast', 'full'], 'tier is fast or full.').optional(),
    only: idList('only lists test ids or names.', 50).optional(),
}, 'A test run');
const ConfirmBody = bodyOf({ intent: worded(INTENT_TEXT).min(1, INTENT_TEXT).max(300, INTENT_TEXT) }, 'Confirming a test');

export interface TestsRouteDeps {
    requireAuth?: RequestHandler;
    requireManageApps?: RequestHandler;
    gateOwnedApp?: RequestHandler;
    tests?: () => Tests;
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
        throw new HttpError(status, status === 404 ? 'not_found' : (status === 403 ? 'forbidden' : 'invalid_test'), out.error, details);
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

    /** The app when the caller may run its tests: an editor who is not the owner gets 403, anyone else 404. */
    async function ownerOnly(req: Request, d: TestDeps): Promise<void> {
        const app = await tests().editableApp(d, String(req.params.id), userOf(req));
        if ('error' in app) throw new HttpError(404, 'not_found', 'App not found');
        if (app.userId !== userOf(req)) throw new HttpError(403, 'owner_only', 'Only the app owner runs its tests: a run uses the owner\'s connectors.');
    }

    router.get('/:id/tests', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, query: ListQuery }), async (req: Request, res: Response) => {
        answer(res, await tests().listTests({ appId: req.params.id, kind: req.query.kind, status: req.query.status }, userOf(req), testDepsFor(res)));
    });

    router.post('/:id/tests/run', requireAuth, requireManageApps, gateOwnedApp, validate({ params: AppParams, body: RunBody }), async (req: Request, res: Response) => {
        const d = testDepsFor(res);
        await ownerOnly(req, d);
        const body = (req.body ?? {}) as Obj;
        const run = () => tests().runTests({ appId: req.params.id, ...(body.tier ? { tier: body.tier } : {}), ...(body.only ? { only: body.only } : {}) }, userOf(req), d);
        // Every test of the app on the draft is the check's round: publishing then shows and reuses its result.
        answer(res, body.tier === 'full' && !body.only ? await asRound(String(req.params.id), userOf(req), run) : await run());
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
        const current = await tests().readTest(String(req.params.id), String(req.params.testId), userOf(req), d);
        if (typeof current.error === 'string') return answer(res, current);
        const t = current.test as Obj;
        const body = req.body as Obj;
        answer(res, await tests().upsertTest({
            appId: req.params.id, kind: t.kind, target: t.target, name: t.name, spec: body.spec, ...(body.intent !== undefined ? { intent: body.intent } : {}),
        }, userOf(req), d, 'person'));
    });

    router.post('/:id/tests/:testId/confirm', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams, body: ConfirmBody }), async (req: Request, res: Response) => {
        answer(res, await tests().confirmTest(String(req.params.id), String(req.params.testId), (req.body as Obj).intent, userOf(req), testDepsFor(res)));
    });

    router.delete('/:id/tests/:testId', requireAuth, requireManageApps, gateOwnedApp, validate({ params: TestParams }), async (req: Request, res: Response) => {
        answer(res, await tests().removeTest(String(req.params.id), String(req.params.testId), userOf(req), testDepsFor(res)));
    });

    return router;
}
