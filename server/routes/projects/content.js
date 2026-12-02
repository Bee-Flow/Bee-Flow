// @typecheck strict
/**
 * Project content routes — a new document or notebook, made inside a project.
 *
 *   POST /:id/documents   editor   a document owned by the caller, filed here
 *   POST /:id/notebooks   editor   a notebook owned by the caller, filed here
 *
 * What is already in a project is listed by GET /:id/resources, and an existing
 * document, meeting note or notebook is filed in or taken out with
 * PUT /:id/resources; both read projects/membership.js. A meeting note is filed
 * at upload time instead: POST /api/transcriptions takes an optional projectId.
 *
 * Whatever is made here is the CALLER's, exactly as if they had made it in
 * their own library and filed it: they alone may delete it, and the project
 * owner may take it out of the project again. Only a collaborative workspace
 * (or a legacy project that is not classified yet) holds documents; a Studio
 * Solution is refused with 409, as membership.isAllowedIn says.
 *
 * POST /:id/documents also takes two options besides `starterId`:
 *   docType 'spreadsheet'  a spreadsheet. Its cells live in a datatable that is
 *                          made first (as Studio's startSheet does) and dropped
 *                          again when the document cannot be made. It sits behind
 *                          the Studio sheet gate (studioDocuments/sheetGate.js),
 *                          run only for this type, after the role gate and the
 *                          project checks: 403 `sheets_unavailable`, 503
 *                          `sheets_unknown`, and nothing is created.
 *   templateId             one of the CALLER's templates (their own, or shared
 *                          with them), copied into a private project document
 *                          from an explicit allow-list (docType, description,
 *                          body, css, settings without sampleValues and
 *                          sectionOverrides, plus `source`); categories, folder,
 *                          visibility and kind are never copied. A template that
 *                          is missing, not readable, not a template or a
 *                          spreadsheet is 404 `template_not_found`.
 * A spreadsheet cannot combine with starterId or templateId, nor templateId with
 * starterId: 400.
 *
 * A notebook made here is a notebook all the same, opened only through
 * /api/notebooks: the same module, capability, feature and `use_notebooks`
 * gates stand in front of its create (routes/projects/notebookGate.js), after
 * the role gate so a non-member still reads a 404. A refusal is 403
 * `notebooks_unavailable`, and nothing is created.
 *
 * A FACTORY router: `makeContentRouter(deps)` takes every collaborator, so its
 * test serves it with fakes and no module mocking; the default export is
 * `makeContentRouter()` over the real modules, for routes/projects.js to mount
 * (`router.use('/', require('./projects/content'))`) behind the /api/projects
 * mount's session and licence gates. Every `/:id…` route starts with
 * `requireProjectRole`: 404 for somebody who is not a member (a project's
 * existence is not probeable), 403 for a role that is too low.
 */

'use strict';

const express = require('express');
const { validate } = require('../../core/http/validate');
const { lazyProjectRoleGate } = require('./roleGate');
const { HttpError, badRequest, conflict, notFound } = require('../../core/http/errors');
const S = require('./contentSchemas');
const { bestEffort } = require('../../utils/bestEffort');

/**
 * @param {{ requireProjectRole?: typeof lazyProjectRoleGate, // (minRole) => middleware named requireProjectRoleMw
 *   getProject?: typeof import('../../stores/projectStore').getProject, // (id) => project | null
 *   getUser?: typeof import('../../stores/userStore').getUser, // (id) => user | null (its organizationId)
 *   documents?: typeof import('../../stores/documentStore'), // stores/documentStore surface ({ createDocument, getDocument })
 *   cells?: typeof import('../../core/documents/sheetCells'), // core/documents/sheetCells surface ({ createSheetTable, dropSheetTable })
 *   requireSheets?: import('express').RequestHandler, // the sheet gate (studioDocuments/sheetGate.makeSheetGate())
 *   notebooks?: typeof import('../../stores/notebookStore'), // stores/notebookStore surface ({ createNotebook })
 *   starters?: typeof import('../../core/documents/documentStarters').starters, // (locale) => document starters
 *   membership?: typeof import('../../projects/membership'), // projects/membership surface ({ isAllowedIn })
 *   changeFeed?: typeof import('../../core/projectContent/changeFeed'), // core/projectContent/changeFeed surface ({ recordItemCreated })
 *   projectOrg?: typeof import('../../projects/projectOrg'), // projects/projectOrg surface
 *   untouched?: typeof import('../../usecases/untouchedDocument.mts').findUntouched, // the creator's own untouched document in this place
 *   createLimiter?: import('express').RequestHandler, // rate-limit middleware for the two creates
 *   requireNotebooks?: import('express').RequestHandler }} [deps]  requireNotebooks: the notebooks gates (notebookGate.makeNotebookGate())
 */
function makeContentRouter(deps = {}) {
    const router = express.Router({ mergeParams: true });

    // The real gate is required on first use, so loading this file does not
    // load the auth and user stores with it.
    const requireRole = deps.requireProjectRole || lazyProjectRoleGate;
    const getProject = (/** @type {string} */ id) => (deps.getProject || require('../../stores/projectStore').getProject)(id);
    const getUser = (/** @type {string} */ id) => (deps.getUser || require('../../stores/userStore').getUser)(id);
    const documents = () => deps.documents || require('../../stores/documentStore');
    const notebooks = () => deps.notebooks || require('../../stores/notebookStore');
    const starters = (/** @type {string | undefined} */ locale) => (deps.starters || require('../../core/documents/documentStarters').starters)(locale);
    const membership = () => deps.membership || require('../../projects/membership');
    const orgOf = () => deps.projectOrg || require('../../projects/projectOrg');
    const untouched = () => deps.untouched || require('../../usecases/untouchedDocument.mts').findUntouched;
    const changeFeed = () => deps.changeFeed || require('../../core/projectContent/changeFeed');

    // Creating is cheap per call but not free (a document composes its house
    // style and writes a first revision). Named, so the ceiling holds across
    // replicas when Redis is there.
    const createLimiter = deps.createLimiter || require('../../utils/perUserRateLimit')
        .perUserRateLimit({ windowMs: 60_000, max: 30, name: 'project-content-create' });

    const requireNotebooks = deps.requireNotebooks || require('./notebookGate').makeNotebookGate();

    /** @type {import('express').RequestHandler | null} */
    let boundSheetGate = null;
    const requireSheets = (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => {
        if (!boundSheetGate) boundSheetGate = deps.requireSheets || require('../studioDocuments/sheetGate').makeSheetGate();
        return boundSheetGate(req, res, next);
    };
    const cells = () => deps.cells || require('../../core/documents/sheetCells');

    // Every route here is behind requireRole, so there is a signed-in user.
    const userIdOf = (/** @type {import('express').Request} */ req) => /** @type {string} */ (req.session?.user?.id);

    /**
     * The project behind a passed role gate, checked to be a container that
     * holds `kind`, and in the creator's own organisation (what is made here is
     * the creator's, and its organisation is theirs; the two must be the same
     * or the project would hold another tenant's item).
     * @param {import('express').Request<{ id: string }>} req
     * @param {string} kind
     * @param {string} noun
     */
    async function loadTarget(req, kind, noun) {
        const project = await getProject(req.params.id);
        // The role gate passed a moment ago; the project can still vanish mid-request.
        if (!project) throw notFound('not_found', 'Not found');
        if (!membership().isAllowedIn(kind, project.kind ?? null)) {
            throw conflict('KIND_NOT_ALLOWED', `A Studio Solution holds no ${noun}. Create it in a project instead.`);
        }
        const user = await getUser(userIdOf(req));
        const { projectOrgOf, belongsToProjectOrg } = orgOf();
        if (!await belongsToProjectOrg(userIdOf(req), await projectOrgOf(project))) {
            throw conflict('project_org_mismatch', `This project belongs to another organization, so a ${kind} you create cannot be filed in it.`);
        }
        return { project, user };
    }

    /**
     * One "created" entry in the project's feed: the audit row and its live
     * event in one transaction (core/projectContent/changeFeed.recordItemCreated), ids
     * only. Never a `resource_added` next to it: the item was made here, not
     * filed from elsewhere, and two rows would count it twice in "since your
     * last visit". After the item exists, so best-effort: the recorder never
     * throws (it logs), because failing the request here would make the
     * client retry and create a second one.
     * @param {string} projectId
     * @param {string} actorId
     * @param {string} itemType
     * @param {string} itemId
     */
    async function recordCreated(projectId, actorId, itemType, itemId) {
        await changeFeed().recordItemCreated({ projectId, itemType, itemId, actorId });
    }

    /**
     * A refusal the document store states on purpose (a cap, an organisation
     * mismatch, house styling that is briefly unavailable) carries a status
     * and a sentence; anything else stays a generic 500.
     * @param {Error & { status?: unknown, errorClass?: string, code?: string }} err
     */
    function fromStoreError(err) {
        const status = Number(err?.status);
        if (Number.isInteger(status) && status >= 400 && status < 600 && status !== 500) {
            return new HttpError(status, err.errorClass || err.code || 'document_invalid', err.message);
        }
        return err;
    }

    // ── Documents ─────────────────────────────────────────────────────

    router.post('/:id/documents', requireRole('editor'), createLimiter, validate({ body: S.NewDocumentBody }), async (/** @type {import('express').Request<{ id: string }>} */ req, res) => {
        const userId = userIdOf(req);
        const { name, docType, starterId, templateId, locale, reuseBlank } = req.body;
        const isSheet = docType === 'spreadsheet';
        if (templateId && starterId) throw badRequest('bad_request', 'Pass either templateId or starterId, not both.');
        if (isSheet && (templateId || starterId)) throw badRequest('bad_request', 'A spreadsheet cannot be made from a template or a starter.');
        let starter = null;
        if (starterId) {
            starter = (starters(locale) || []).find((s) => s.id === starterId) || null;
            if (!starter) throw badRequest('unknown_starter', 'starterId is not one of the document starters.');
        }
        const { project } = await loadTarget(req, 'document', 'documents');

        // Project content is a plain, private document of its owner: a starter
        // or template is a TEMPLATE in the library, and templates and team
        // sharing are the library's business, not the project's.
        // loadTarget has checked the creator belongs to the project's organisation.
        const base = { userId, name, kind: 'document', visibility: 'private', projectId: project.id, projectOrgChecked: true };
        // "New page" again, while the one started before is still empty: that one, not a second "Untitled page".
        if (reuseBlank && !starterId && !templateId) {
            const blank = await untouched()(base, docType);
            if (blank) return void res.status(200).json({ document: blank });
        }

        let document;
        if (isSheet) {
            // The sheet gate, as a promise inside the handler (the Studio duplicateSheet way).
            await new Promise((resolve, reject) => {
                Promise.resolve().then(() => requireSheets(req, res, (/** @type {unknown} */ err) => (err ? reject(err) : resolve(undefined)))).catch(reject);
            });
            const table = await cells().createSheetTable({ ownerUserId: userId, name });
            try {
                document = await documents().createDocument({ ...base, docType: 'spreadsheet', sheetTableId: table.id, ...(typeof locale === 'string' ? { sheetLocale: locale } : {}) });
            } catch (err) {
                await cells().dropSheetTable(userId, table.id).catch((e) => bestEffort('routes/projects/content:makeContentRouter', e));
                throw fromStoreError(err);
            }
        } else if (templateId) {
            // The store returns only what the caller may read; say nothing about the rest.
            const tpl = await documents().getDocument(templateId, userId);
            if (!tpl || tpl.kind !== 'template' || tpl.docType === 'spreadsheet') throw notFound('template_not_found', 'Template not found');
            // An explicit allow-list: never categories, folder, visibility or kind.
            /** @type {Record<string, unknown>} */
            const settings = { ...tpl.settings, source: { documentId: tpl.id, versionId: tpl.versionId } };
            delete settings.sampleValues;
            delete settings.sectionOverrides;
            try {
                document = await documents().createDocument({
                    ...base, docType: tpl.docType, description: tpl.description, bodyHtml: tpl.bodyHtml, css: tpl.css, settings,
                });
            } catch (err) {
                throw fromStoreError(err);
            }
        } else {
            try {
                document = await documents().createDocument({
                    ...base,
                    docType: docType || starter?.docType,
                    description: starter?.description,
                    bodyHtml: starter?.bodyHtml,
                    css: starter?.css,
                    settings: starter?.settings,
                });
            } catch (err) {
                throw fromStoreError(err);
            }
        }

        await recordCreated(project.id, userId, 'document', document.id);
        res.status(201).json({ document });
    });

    // ── Notebooks ─────────────────────────────────────────────────────

    router.post('/:id/notebooks', requireRole('editor'), requireNotebooks, createLimiter, validate({ body: S.NewNotebookBody }), async (/** @type {import('express').Request<{ id: string }>} */ req, res) => {
        const userId = userIdOf(req);
        const { name, description } = req.body;
        const { project, user } = await loadTarget(req, 'notebook', 'notebooks');

        const notebook = await notebooks().createNotebook({
            userId,
            name,
            description: description || '',
            projectId: project.id,
            organizationId: orgOf().itemOrgFor(project, user),
        });

        await recordCreated(project.id, userId, 'notebook', notebook.id);
        res.status(201).json({ notebook });
    });

    return router;
}

/** @typedef {import('express').Router & Record<string, unknown>} RouterExports */
module.exports = makeContentRouter();
/** @type {RouterExports} */ (module.exports).makeContentRouter = makeContentRouter;
