/**
 * App Studio: the code of an app over HTTP (the AI builder writes it with the app_code_* tools,
 * a person in the Code panel). Mounted at /api/studio-apps (../studioApps.js).
 *
 *   GET /:id/code?build=<id>           the files, the declared components and a build: the one
 *                                      `build` names (the editor's draft pin, saved or not), else
 *                                      the one the stored definition pins. `stale` when that build
 *                                      was made for another data model or other component schemas
 *                                      than the app has now; `current` the stored build that matches
 *                                      them (a rebuild after a model save, code/rebuildAfterModel.mts),
 *                                      with the pin the editor puts in its draft. A `build` the store
 *                                      no longer has (a save pinned another, the prune removed it)
 *                                      answers no build, `stale`, and the stored pin as `current`
 *   GET /:id/code/file?path=<path>     one file's text and version
 *   PUT /:id/code/file?path=<path>     write it: { text, expectedVersion } compare-and-set per file
 *                                      (0 creates only), within STUDIO_APP_CODE_BYTES; 409 with the
 *                                      version there now when it moved on. Audited (path, version,
 *                                      size; never the text)
 *   DELETE /:id/code/file?path=<path>  delete it: { expectedVersion }, the same compare-and-set
 *   POST /:id/code/build               build the working tree against the stored draft; answers the
 *                                      report and the pin the editor saves into its draft. { libraries? } is the
 *                                      draft's pins on the organisation's libraries ({ name: release hash }) when the
 *                                      editor has not saved them yet: only releases of the app's own organisation
 *                                      build, and the pin answered carries them
 *   GET /:id/code/artifacts/:digest    a build's bundle, for the frame that draws the components
 *   POST /:id/code/check-model         before a data-model save: would the pinned code still type-check
 *                                      against { model }? Runs only when the model changes the code's
 *                                      types; stores nothing (buildWorker.mts trialTypecheck). One
 *                                      compiler run from the person's build budget (buildBudget.mts)
 *   POST /:id/code/check-step          { code, language? }: the TypeScript of a code step of an action, checked by the
 *                                      TypeScript 7 of the builds: { ok, diagnostics: [{ line, col, code, message }] }.
 *                                      Not under the switch of code components (the step runs on the server); one
 *                                      compiler run from the person's build budget; the owner's (writing code stays
 *                                      with app management)
 *   POST /:id/code/errors              the app page reports failures of its code components:
 *                                      { errors: [{ component, buildId, kind }] }, classes only (no
 *                                      message, no value); counted for the watch after going live
 *                                      (code/errorCounter.mts). Only for a build the caller may load;
 *                                      STUDIO_APP_CODE_ERROR_REPORTS_PER_MINUTE reports per person
 *
 * Who may do what:
 *   - The files and the build are editing the app: the owner only; anyone else gets the uniform 404.
 *   - An artifact is opening the app: the owner (an artifact of any green build of the app, so a
 *     build the editor pinned in a draft it has not saved yet draws at once), or a viewer of the
 *     published app in its audience (only an artifact of the build the published definition
 *     pins). Content-addressed, so it is served immutable.
 *   - While code components are off for the app's organisation, the list says so and no artifact
 *     is served: a code component draws nothing then.
 */

import { createRequire } from 'node:module';
import type { Request, Response } from 'express';
import { buildAppCode, buildMatches, expectedBuildId, pinOf as buildPin, trialTypecheck } from '../../appStudio/code/buildWorker.mts';
import { isHashRef, schemaHash } from '../../appStudio/code/codeComponents.mts';
import { buildReport, writeCodeFile } from '../../appStudio/code/codeTree.mts';
import { ISOLATION_CODE, ISOLATION_MESSAGE } from '../../appStudio/code/compilerProcess.mts';
import { createVisualComponent } from '../../appStudio/code/visualProject.mts';
import { codeBuildBudget } from '../../appStudio/code/buildBudget.mts';
import { CODE_ERROR_KINDS, codeErrorCounter, reporterKey } from '../../appStudio/code/errorCounter.mts';
import { codeComponentsRefusal } from '../../appStudio/codePolicy.mts';
import { compileStepCode } from '../../appStudio/code/stepTypescript.mts';
import { canonLibraryPins } from '../../appStudio/code/libraryPins.mts';
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { readProjectBundle } from '../../appStudio/code/projectArtifacts.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: (err?: unknown) => void) => unknown;
type Obj = Record<string, unknown>;
type StudioApp = { id: string; userId: string; organizationId?: string | null; isPublished?: boolean; definition?: Obj; publishedDefinition?: Obj | null };

const express = nodeRequire('express') as typeof import('express');
const { requireAuth } = nodeRequire('../../auth/permissions.js') as { requireAuth: Handler };
const { audienceFor, requireManageApps } = nodeRequire('./access.js') as { audienceFor: (req: Request) => Promise<{ orgIdArr: string[]; userGroups: string[] }>; requireManageApps: Handler };
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z, worded } = nodeRequire('../../core/http/schemaParts.js') as { z: typeof import('zod').z; worded: (text: string) => import('zod').ZodString };
const { HttpError } = nodeRequire('../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const studioAppStore = nodeRequire('../../stores/studioAppStore.js') as {
    getStudioApp: (id: string) => Promise<StudioApp | null>;
    canReadStudioAppAsync: (app: StudioApp, userId: string, groups: string[], orgIds: string[], session: Request['session']) => Promise<boolean>;
};
const store = (): CodeStore => (nodeRequire('../../stores/studioAppCode/index.mts') as { codeStore: () => CodeStore }).codeStore();

const { LIMITS } = nodeRequire('../../appStudio/componentSpecs/limits.js') as { LIMITS: { MAX_CODE_STEP_CHARS: number } };
const APP_ID_TEXT = "The app id is the id in the app's address.";
const PATH_TEXT = 'path is the path of a file in the code tree, such as components/OrderTimeline/index.tsx.';
const SHA_TEXT = 'The artifact is named by the 64 hexadecimal characters of its sha256.';
const appId = worded(APP_ID_TEXT).min(1, APP_ID_TEXT).max(200, APP_ID_TEXT);
const isHex64 = (s: string): boolean => s.length === 64 && [...s].every((ch) => (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'));
const AppParams = z.object({ id: appId }).strict();
const ArtifactParams = z.object({ id: appId, digest: worded(SHA_TEXT).refine(isHex64, SHA_TEXT) }).strict();
const NoQuery = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({}).strict());
const BUILD_TEXT = 'build is the id of a build of this app: sha256: and 64 hexadecimal characters.';
const OverviewQuery = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({ build: worded(BUILD_TEXT).refine(isHashRef, BUILD_TEXT).optional() }).strict());
const MODEL_TEXT = 'model is the data model the save would write, as the editor holds it.';
const ModelBody = z.object({ model: z.record(z.string(), z.unknown(), { error: () => MODEL_TEXT }) }).strict();
const FileQuery = z.object({ path: worded(PATH_TEXT).min(1, PATH_TEXT).max(200, PATH_TEXT) }).strict();
const TEXT_TEXT = 'text is the whole new text of the file.';
const VERSION_TEXT = 'expectedVersion is the version of the file you edited (0 to create it only when it is not there yet).';
const expectedVersion = z.number({ error: () => VERSION_TEXT }).int(VERSION_TEXT).min(0, VERSION_TEXT);
const WriteBody = z.object({ text: z.string({ error: () => TEXT_TEXT }), expectedVersion }).strict();
const DeleteBody = z.object({ expectedVersion: expectedVersion.min(1, VERSION_TEXT) }).strict();
const LIBRARIES_TEXT = 'libraries is { <library name>: "sha256:<hash of a release>" }.';
const BuildBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({
    libraries: z.record(z.string().max(60), z.string().max(80), { error: () => LIBRARIES_TEXT }).optional(),
    create: z.object({ name: z.string().min(1).max(60), label: z.string().trim().min(1).max(80) }).strict().optional(),
}).strict());
const ERRORS_TEXT = 'errors is a list of at most 20 { component, buildId, kind } entries.';
const COMPONENT_TEXT = 'component is the name of a code component of the app.';
const ErrorEntry = z.object({
    component: worded(COMPONENT_TEXT).min(1, COMPONENT_TEXT).max(64, COMPONENT_TEXT),
    buildId: z.string().max(80).nullable(),
    kind: z.enum(CODE_ERROR_KINDS),
}).strict();
const ErrorsBody = z.object({ errors: z.array(ErrorEntry, { error: () => ERRORS_TEXT }).min(1, ERRORS_TEXT).max(20, ERRORS_TEXT) }).strict();
const CODE_TEXT = 'code is the source of the code step.';
const CheckStepBody = z.object({ code: z.string({ error: () => CODE_TEXT }).min(1, CODE_TEXT).max(LIMITS.MAX_CODE_STEP_CHARS, `code is at most ${LIMITS.MAX_CODE_STEP_CHARS} characters.`), language: z.enum(['ts', 'js']).optional() }).strict();
const { spendLimiter } = nodeRequire('../../utils/perUserRateLimit.js') as { spendLimiter: (o: { env: string; fallback: number; name: string }) => Handler };
const errorReportLimiter = spendLimiter({ env: 'STUDIO_APP_CODE_ERROR_REPORTS_PER_MINUTE', fallback: 30, name: 'studio-app-code-errors' });

function userIdOf(req: Request): string | null {
    const session = (req as Request & { session?: { user?: { id?: string } } }).session;
    return session?.user?.id || null;
}

const notFound = (what = 'App not found'): Error => new HttpError(404, 'not_found', what);

async function ownedApp(req: Request): Promise<StudioApp> {
    const app = await studioAppStore.getStudioApp(String(req.params.id));
    if (!app) throw notFound();
    if (app.userId === userIdOf(req)) return app;
    // A builder of the app reads its code (the decision table, appStudio/buildRights.mts).
    const access = nodeRequire('./access.js') as { buildAccessOf: (r: Request, a: StudioApp) => Promise<string | null>; ownerOnlyError: () => Error };
    const role = await access.buildAccessOf(req, app);
    if (role === 'builder') return app;
    throw role === 'refused' ? access.ownerOnlyError() : notFound();
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const pinOf = (def: unknown): Obj => (isObj(def) && isObj(def.code) ? def.code : {});

type BuildRow = NonNullable<Awaited<ReturnType<CodeStore['getBuild']>>>;
const summaryOf = (b: BuildRow) => ({ buildId: b.buildId, status: b.status, diagnostics: b.diagnostics, createdAt: b.createdAt, artifact: b.artifacts.bundle ?? null });

async function dataModelOf(app: StudioApp): Promise<unknown> {
    const dataStore = nodeRequire('../../stores/studioAppDataStore') as { getDataModel(appId: string, ownerId: string): Promise<{ model?: unknown } | null> };
    return (await dataStore.getDataModel(app.id, app.userId))?.model ?? null;
}

/** Return a replacement build and pin if this project no longer matches the app. */
async function freshness(app: StudioApp, build: BuildRow): Promise<{ stale: boolean; current: Obj | null }> {
    const def = app.definition || {};
    // The libraries are the ones the build was made with: moving a pin is the editor's own act and makes no build stale.
    const pinned = { ...def, code: { tree: build.treeHash, libraries: build.libraries } };
    const dataModel = await dataModelOf(app);
    if (await buildMatches({ appId: app.id, store: store(), def: pinned, dataModel }, build)) return { stale: false, current: null };
    const expected = expectedBuildId(pinned, dataModel);
    const now = expected && await store().getBuild(app.id, expected);
    if (!now) return { stale: true, current: null };
    const pin: Obj = { tree: now.treeHash, build: now.buildId, schema: schemaHash(def.codeComponents), ...(Object.keys(now.libraries).length ? { libraries: now.libraries } : {}) };
    if (now.status === 'ok' && now.artifacts.bundle) pin.bundle = now.artifacts.bundle;
    return { stale: true, current: { ...summaryOf(now), pin } };
}

async function overview(req: Request, res: Response): Promise<void> {
    const app = await ownedApp(req);
    res.set('Cache-Control', 'no-store');
    const off = await codeComponentsRefusal(app.organizationId ?? null);
    const def = app.definition || {};
    const components = Object.keys(isObj(def.codeComponents) ? def.codeComponents : {}).sort();
    if (off) {
        res.json({ off, files: [], components, build: null, stale: false, current: null });
        return;
    }
    const asked = (req.query as { build?: string }).build;
    const pinned = pinOf(def).build;
    const buildId = asked ?? (typeof pinned === 'string' ? pinned : null);
    const build = buildId ? await store().getBuild(app.id, buildId) : null;
    const files = (await store().listFiles(app.id)).map((f) => ({ path: f.path, size: f.size, version: f.fileVersion, origin: f.origin, updatedAt: f.updatedAt }));
    if (!build && asked) {
        const replaced = await storedPinInstead(app, asked);
        if (replaced) {
            res.json({ off: null, files, components, build: null, stale: true, current: replaced });
            return;
        }
    }
    const fresh = build ? await freshness(app, build) : { stale: false, current: null };
    res.json({ off: null, files, components, build: build ? summaryOf(build) : null, ...fresh });
}

/**
 * The draft asks for a build the store no longer has: a definition save pinned another one in the
 * stored definition (definitionBuild.mts) and the prune let the draft's go. The stored pin is then
 * what the draft takes over (with its pin), or the build that matches the app now when the product
 * made one; null when the stored definition pins nothing that is stored either.
 */
async function storedPinInstead(app: StudioApp, asked: string): Promise<Obj | null> {
    const pin: Obj = { ...pinOf(app.definition) };
    delete pin.off;
    if (typeof pin.build !== 'string' || pin.build === asked) return null;
    const stored = await store().getBuild(app.id, pin.build);
    if (!stored) return null;
    return (await freshness(app, stored)).current ?? { ...summaryOf(stored), pin };
}

async function readFile(req: Request, res: Response): Promise<void> {
    const app = await ownedApp(req);
    const file = await store().readFile(app.id, String(req.query.path));
    if (!file) throw notFound('File not found');
    res.set('Cache-Control', 'no-store');
    res.json({ path: file.path, version: file.fileVersion, text: file.text });
}

/**
 * The builds whose artifacts the caller may load: for the owner the draft's, the published one's
 * and the green build that has `digest` (the artifact asked for); the published one's for a viewer.
 */
async function allowedBuilds(req: Request, app: StudioApp, digest: string | null = null): Promise<string[]> {
    const userId = userIdOf(req);
    if (!userId) return [];
    const out: string[] = [];
    const published = pinOf(app.publishedDefinition).build;
    if (app.userId === userId) {
        const draft = pinOf(app.definition).build;
        if (typeof draft === 'string') out.push(draft);
        if (typeof published === 'string') out.push(published);
        // The owner draws any green build of the app: one just built is pinned in the editor's draft before it is saved.
        const green = digest ? await store().greenBuildOf(app.id, digest) : null;
        if (green && !out.includes(green)) out.push(green);
        return out;
    }
    if (digest && pinOf(app.publishedDefinition).bundle !== digest) return [];
    const { orgIdArr, userGroups } = await audienceFor(req);
    if (app.isPublished && typeof published === 'string' && (await studioAppStore.canReadStudioAppAsync(app, userId, userGroups, orgIdArr, req.session))) out.push(published);
    return out;
}

async function artifact(req: Request, res: Response): Promise<void> {
    const app = await studioAppStore.getStudioApp(String(req.params.id));
    if (!app) throw notFound();
    const sha = `sha256:${String(req.params.digest)}`;
    const builds = await allowedBuilds(req, app, sha);
    if (!builds.length || (await codeComponentsRefusal(app.organizationId ?? null))) throw notFound();
    for (const id of builds) {
        const build = await store().getBuild(app.id, id);
        const bytes = await readProjectBundle(store(), app.id, build, sha);
        if (!bytes) continue;
        // Text, never a script: the host reads it and hands it to the sealed frame; same-origin it
        // must not be loadable as code (nosniff holds the type).
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(bytes);
        return;
    }
    throw notFound('Artifact not found');
}

type AuditCodeFile = (e: { app: StudioApp; actorId: string | null; path: string; change: 'written' | 'deleted'; fileVersion?: number | null; bytes?: number | null; origin?: string | null }) => Promise<void>;
const auditCodeFile: AuditCodeFile = (e) => (nodeRequire('../../appStudio/publicationAudit.js') as { auditCodeFile: AuditCodeFile }).auditCodeFile(e);

/** The owner's app with code components on for its organisation; refused with the switch's sentence otherwise. */
async function editableApp(req: Request): Promise<StudioApp> {
    const app = await ownedApp(req);
    const off = await codeComponentsRefusal(app.organizationId ?? null);
    if (off) throw new HttpError(409, 'code_off', off);
    return app;
}

/** A file written by hand, compare-and-set on its version: 409 with the version there now when it moved on. */
async function writeFile(req: Request, res: Response): Promise<void> {
    const app = await editableApp(req);
    const path = String(req.query.path);
    const body = req.body as { text: string; expectedVersion?: number };
    const userId = userIdOf(req);
    const out = await writeCodeFile({ appId: app.id, orgId: app.organizationId ?? null, userId, def: app.definition ?? {} }, path, body.text, { expectedVersion: body.expectedVersion, origin: 'person' });
    res.set('Cache-Control', 'no-store');
    if (!out.ok && out.conflict) {
        res.status(409).json({ error: 'The file changed since you opened it.', code: 'code_file_conflict', current: out.current });
        return;
    }
    // The rule it broke rides along, so the screen says which in the person's language.
    if (!out.ok) throw new HttpError(422, 'code_file_invalid', out.error, 'reason' in out && out.reason ? { reason: out.reason } : undefined);
    if (out.changed) await auditCodeFile({ app, actorId: userId, path, change: 'written', fileVersion: out.fileVersion, bytes: Buffer.byteLength(body.text, 'utf8'), origin: 'person' });
    res.json({ path, version: out.fileVersion, sha256: out.sha256, changed: out.changed });
}

/** A file deleted by hand, compare-and-set on its version. */
async function deleteFile(req: Request, res: Response): Promise<void> {
    const app = await editableApp(req);
    const path = String(req.query.path);
    const expected = Number((req.body as { expectedVersion: number }).expectedVersion);
    const out = await store().deleteFile(app.id, path, expected);
    res.set('Cache-Control', 'no-store');
    if (!out.ok && out.current === null) throw notFound('File not found');
    if (!out.ok) {
        res.status(409).json({ error: 'The file changed since you opened it.', code: 'code_file_conflict', current: out.current });
        return;
    }
    await auditCodeFile({ app, actorId: userIdOf(req), path, change: 'deleted', fileVersion: expected, origin: 'person' });
    res.json({ path, deleted: true });
}

/** Store the build. Its pin is applied with the editor's next normal definition save. */
async function buildTree(req: Request, res: Response): Promise<void> {
    const app = await editableApp(req);
    const dataModel = await dataModelOf(app);
    const { libraries: asked, create } = req.body as import('zod').infer<typeof BuildBody>;
    if (create) {
        const out = await createVisualComponent({ appId: app.id, orgId: app.organizationId ?? null, def: app.definition ?? {},
            dataModel, userId: userIdOf(req), store: store() }, create.name, create.label);
        res.set('Cache-Control', 'no-store');
        if (!out.ok) {
            if ('build' in out && out.build?.diagnostics.some(d => d.code === ISOLATION_CODE)) {
                throw new HttpError(503, 'studio_compiler_isolation', ISOLATION_MESSAGE);
            }
            throw new HttpError(409, 'component_creation_failed', out.error);
        }
        await auditCodeFile({ app, actorId: userIdOf(req), path: out.path, change: 'written', fileVersion: 1, origin: 'person' });
        res.json({ ...out.build, name: out.name, declaration: out.declaration, pin: out.pin });
        return;
    }
    let def: Obj = app.definition ?? {};
    let libraries: Record<string, string> | undefined;
    if (asked !== undefined) {
        const problems: string[] = [];
        libraries = canonLibraryPins(asked, (_code, _path, message) => problems.push(message));
        if (problems.length) throw new HttpError(422, 'library_pin_invalid', problems[0]);
        def = { ...def, code: { ...pinOf(def), ...(libraries ? { libraries } : { libraries: undefined }) } };
    }
    const outcome = await buildAppCode({ appId: app.id, orgId: app.organizationId ?? null, def, dataModel, userId: userIdOf(req), store: store() });
    res.set('Cache-Control', 'no-store');
    res.json({ ...buildReport(outcome), pin: { ...buildPin(outcome), ...(libraries ? { libraries } : {}) } });
}

async function checkModel(req: Request, res: Response): Promise<void> {
    const app = await ownedApp(req);
    res.set('Cache-Control', 'no-store');
    if (await codeComponentsRefusal(app.organizationId ?? null)) {
        res.json({ changed: false, ok: true, diagnostics: [] });
        return;
    }
    const body = req.body as { model: Obj };
    res.json(await trialTypecheck({ appId: app.id, orgId: app.organizationId ?? null, def: app.definition, dataModel: body.model, store: store() }));
}

/** The TypeScript of a code step, checked: the same compile path the step takes when it runs. */
async function checkStep(req: Request, res: Response): Promise<void> {
    await ownedApp(req);
    const body = req.body as { code: string; language?: 'ts' | 'js' };
    const out = await compileStepCode({ language: body.language ?? 'ts', source: body.code });
    res.set('Cache-Control', 'no-store');
    res.json(out.ok ? { ok: true, diagnostics: [] } : { ok: false, diagnostics: out.diagnostics });
}

/** Per pinned build (the draft's, the published one's), the components the definition pinning it declares. */
function declaredPerBuild(app: StudioApp): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const def of [app.definition, app.publishedDefinition]) {
        const build = pinOf(def).build;
        if (typeof build !== 'string' || !isObj(def) || !isObj(def.codeComponents)) continue;
        out.set(build, new Set([...(out.get(build) ?? []), ...Object.keys(def.codeComponents)]));
    }
    return out;
}

/**
 * Failures of code components seen on the app page, counted per component, build and class for
 * the watch after going live. Only a build the caller may load counts (the owner's draft or
 * published build, a viewer's published one), and only a component the definition pinning that
 * build declares; one person counts once per component, class and minute. Anyone who may load
 * none gets the uniform 404.
 */
async function reportErrors(req: Request, res: Response): Promise<void> {
    const app = await studioAppStore.getStudioApp(String(req.params.id));
    if (!app) throw notFound();
    const builds = await allowedBuilds(req, app);
    if (!builds.length && app.userId !== userIdOf(req)) throw notFound();
    const counter = codeErrorCounter();
    const declared = declaredPerBuild(app);
    const reporter = reporterKey(userIdOf(req) ?? '');
    let recorded = 0;
    for (const e of (req.body as { errors: Array<{ component: string; buildId: string | null; kind: typeof CODE_ERROR_KINDS[number] }> }).errors) {
        if (e.buildId === null || !builds.includes(e.buildId) || !declared.get(e.buildId)?.has(e.component)) continue;
        if (counter.record({ appId: app.id, buildId: e.buildId, component: e.component, kind: e.kind, reporter })) recorded += 1;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ recorded });
}

export const codeRouter = express.Router();
codeRouter.get('/:id/code', requireAuth, validate({ params: AppParams, query: OverviewQuery }), overview);
codeRouter.get('/:id/code/file', requireAuth, validate({ params: AppParams, query: FileQuery }), readFile);
codeRouter.get('/:id/code/artifacts/:digest', requireAuth, validate({ params: ArtifactParams, query: NoQuery }), artifact);
codeRouter.put('/:id/code/file', requireAuth, requireManageApps, validate({ params: AppParams, query: FileQuery, body: WriteBody }), writeFile);
codeRouter.delete('/:id/code/file', requireAuth, requireManageApps, validate({ params: AppParams, query: FileQuery, body: DeleteBody }), deleteFile);
codeRouter.post('/:id/code/build', requireAuth, requireManageApps, codeBuildBudget, validate({ params: AppParams, query: NoQuery, body: BuildBody }), buildTree);
codeRouter.post('/:id/code/check-model', requireAuth, codeBuildBudget, validate({ params: AppParams, query: NoQuery, body: ModelBody }), checkModel);
codeRouter.post('/:id/code/check-step', requireAuth, requireManageApps, codeBuildBudget, validate({ params: AppParams, query: NoQuery, body: CheckStepBody }), checkStep);
codeRouter.post('/:id/code/errors', requireAuth, errorReportLimiter, validate({ params: AppParams, query: NoQuery, body: ErrorsBody }), reportErrors);
