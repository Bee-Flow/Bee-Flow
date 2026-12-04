// @typecheck
/**
 * Document Store — rendered documents (invoices, quotes, letters) as two text
 * slots: the body markup and the stylesheet.
 *
 * WHY NOT RustFS, when webpages uses it. A webpage is a project: three slots,
 * arbitrary extra files, binary assets, a SQLite database, version snapshots of
 * all of it. An invoice is a page of markup and a stylesheet — kilobytes, read
 * on every render, never streamed. Putting those in Postgres removes a network
 * round-trip per read AND removes a hard dependency: webpageStore.writeSlot
 * throws outright when RustFS is unconfigured, which would make documents
 * unavailable on a self-host that never set object storage up. The size caps
 * below are what keeps that honest.
 *
 * WHY THE TABLES ARE `studio_documents` AND NOT `documents`. That name was
 * already taken — stores/knowledgeBases.js owns a `documents` table for
 * knowledge-base source documents (tenant_id, knowledge_base_id, chunk_count).
 * Claiming it here did not collide loudly: `CREATE TABLE IF NOT EXISTS` simply
 * did nothing, and the first `CREATE INDEX ... (user_id)` then failed against
 * somebody else's schema, so every create answered `column "user_id" does not
 * exist`. The prefix matches the route (/api/studio-documents) and the Studio
 * section, which is where the rest of this feature already lives.
 *
 * WHAT A SLOT HOLDS. `bodyHtml` is the document's BODY markup only — no
 * <html>, <head> or <body> wrapper, no <style>. `css` is the stylesheet,
 * including the @page rules that decide paper size and margins. The wrapper is
 * built at render time by services/documentCompose.js, which is what lets the
 * hand-editor round-trip: what contenteditable hands back IS body.innerHTML, so
 * it maps onto the slot with nothing to parse out.
 */

const crypto = require('crypto');
const contentCrypto = require('./lib/documentCrypto');
const { run, getOne, getAll, exec, withTransaction } = contentCrypto.readingDb(require('../db'));
const { makeStoreInit } = require('./lib/storeInit');
const { runDdl, CODES } = require('./lib/_ddl');
const { projectRoleOf, canEditAs } = require('./lib/projectRole');
const versions = require('./documentVersions');
const { isCoEdited } = require('./lib/coEditGuard');
const solutionTemplates = require('./document/solutionTemplates');
const managedParts = require('./managedPartsDefault');
const notebookLibrary = require('./notebookLibrary');
const { sharingDdl, sharingSql, editSharingSql, visibilitySql, audienceSql, audienceFilterSql } = require('./lib/documentSharing');
const { SHEET_DOC_TYPE, applySheetRules, keepSheetOnUpdate, sheetSettingsForCreate } = require('./lib/sheetDocument');

// A document is a person-sized artefact. 512 KB of markup (DOCUMENT_MAX_BODY_KB) is already a
// very long invoice; the cap exists so a runaway model or a paste-bomb cannot turn a Postgres row
// into something the PDF renderer will choke on anyway. A designed document's pictures are kept
// apart (document/documentPictures.mts) and do not count.
const documentPictures = require('./document/documentPictures.mts');
const libraryFileModule = require('./document/libraryFiles.mts'), { FILE_DOC_TYPE } = libraryFileModule;
const MAX_HTML_BYTES = documentPictures.documentPictureLimits().bodyBytes;
const { MAX_CSS_BYTES } = documentPictures;
// The house style a document is stored with (the organisation's, or none when it opts out).
const houseStyleCssFor = (doc, orgId) => require('../core/documents/renderFilledDocument').houseStyleCssFor(doc, orgId);
// Far deeper than anything the editor makes.
const MAX_PAGE_DEPTH = 500;

// The kinds the UI knows how to label and the model is told to pick from. An
// unknown value is stored as 'document' rather than rejected — the type is a
// display hint, never a permission. ONE of them changes what the slots hold:
// a 'presentation' keeps a slide OUTLINE (the deck markdown of
// core/documents/deckModel.js) in the body slot and nothing in `css`, and
// renders through core/documents/deckDocument.js instead of the composer.
//
// A 'page' is the other one: a document written in the rich-text editor
// (BeeEditor) instead of designed in the frame, and the kind a project
// creates by default. Its body slot holds the editor's HTML, SANITISED ON
// EVERY WRITE (not only on render as a designed document is): it is edited
// together, live, and what one person stores is what the next one's editor
// loads. Its `css` stays empty; it prints with the house style and the page
// stylesheet of core/documents/pageDocument.js.
// A 'spreadsheet' keeps its cells in a datatable (stores/lib/sheetDocument.js); a 'file' is a Word, Excel,
// PowerPoint, PDF or picture file kept as it is, with its versions (document/libraryFiles.mts).
const DOC_TYPES = Object.freeze(['invoice', 'quote', 'letter', 'report', 'security', 'document', 'presentation', 'page', 'spreadsheet', 'file']);
const DEFAULT_DOC_TYPE = 'document';
const DECK_DOC_TYPE = 'presentation';
const PAGE_DOC_TYPE = 'page';
// The library's 'designed': written in the frame (no deck, page or sheet).
const DESIGNED_FILTER = 'designed';

// A presentation's settings may carry a template deck (two backdrop pictures
// and a logo, as data: URLs — see core/documents/pptxTemplate.js), which a
// letter never needs. The cap is per type so a deck can hold its own template
// without every invoice being allowed to grow to it.
const MAX_SETTINGS_BYTES = 256 * 1024;
const MAX_DECK_SETTINGS_BYTES = 4 * 1024 * 1024;

function normaliseType(t) {
    return DOC_TYPES.includes(t) ? t : DEFAULT_DOC_TYPE;
}

/**
 * A page body as it may be stored: the composer's sanitiser (no script, no
 * remote fetch, no forms), applied on write. Required on first use so loading
 * the store does not load jsdom. Its time grows with the square of the depth,
 * so the depth is measured first (utils/htmlNesting.mts).
 *
 * @param {unknown} html
 */
function sanitizePageBody(html) {
    const { depth } = require('../utils/htmlNesting.mts').measureHtml(String(html ?? ''), { maxDepth: MAX_PAGE_DEPTH });
    if (depth > MAX_PAGE_DEPTH) throw Object.assign(new Error('This page has too many parts inside one another to be stored.'), { status: 422, errorClass: 'document_too_deep' });
    return require('../services/documentCompose').sanitizeDocumentBody(String(html ?? ''));
}

const initDB = makeStoreInit('DocumentStore', async () => { // stepwise: a boot migration; every statement is idempotent and the next boot re-runs what a failed one left
    await exec(`
        CREATE TABLE IF NOT EXISTS studio_documents (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT 'Untitled document',
            doc_type TEXT NOT NULL DEFAULT 'document',
            description TEXT DEFAULT '',
            body_html TEXT NOT NULL DEFAULT '',
            css TEXT NOT NULL DEFAULT '',
            settings JSONB DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_studio_documents_user ON studio_documents(user_id);
        CREATE INDEX IF NOT EXISTS idx_studio_documents_updated ON studio_documents(user_id, updated_at DESC);
    `);

    await exec(`
        CREATE TABLE IF NOT EXISTS studio_document_versions (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL REFERENCES studio_documents(id) ON DELETE CASCADE,
            summary TEXT DEFAULT '',
            body_html TEXT NOT NULL DEFAULT '',
            css TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_studio_document_versions_doc
            ON studio_document_versions(document_id, created_at DESC);
    `);
    await exec(`
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS organization_id TEXT;
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'document';
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private';
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS folder_id TEXT;
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS categories JSONB NOT NULL DEFAULT '[]';
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS version_id TEXT;
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS baseline_version_id TEXT;
        ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE studio_document_versions ADD COLUMN IF NOT EXISTS snapshot JSONB;
        CREATE TABLE IF NOT EXISTS studio_document_folders (
            id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, parent_id TEXT REFERENCES studio_document_folders(id)
        );
        CREATE INDEX IF NOT EXISTS idx_studio_documents_library ON studio_documents(organization_id, visibility, kind);
        UPDATE studio_documents d SET organization_id = u."organizationId" FROM users u
            WHERE d.user_id = u.id AND d.organization_id IS NULL;
        UPDATE studio_documents SET version_id = 'baseline-' || id, baseline_version_id = 'baseline-' || id WHERE version_id IS NULL;
        INSERT INTO studio_document_versions(id, document_id, summary, body_html, css, snapshot)
            SELECT version_id, id, 'Initial revision', body_html, css,
                jsonb_build_object('id', id, 'userId', user_id, 'name', name, 'docType', doc_type,
                    'description', description, 'bodyHtml', body_html, 'css', css, 'settings', settings,
                    'kind', kind, 'versionId', version_id, 'organizationId', organization_id)
            FROM studio_documents ON CONFLICT (id) DO NOTHING;
    `);
    await exec(sharingDdl('studio_documents'));
    await exec(`CREATE TABLE IF NOT EXISTS studio_sheet_documents (datatable_id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES studio_documents(id) ON DELETE CASCADE)`);
    // Project membership (projects/membership.js, kind 'document').
    //
    // A NULL project_id is today's document exactly: its owner's, private. A set
    // one files it into a collaborative project, where every member may read it
    // and editors may change its content (see getDocument / updateDocument).
    // Soft reference, like notebooks.project_id: deleting a project detaches its
    // documents (clearProjectFromDocuments) and never deletes them, and a hard
    // FK would tie this store's boot order to the project store's.
    const ddl = await runDdl('documentStore', [
        `ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS project_id TEXT`,
        `CREATE INDEX IF NOT EXISTS idx_studio_documents_project ON studio_documents(project_id, updated_at DESC)
            WHERE project_id IS NOT NULL`,
        {
            sql: `UPDATE studio_documents SET project_id = NULL
                WHERE project_id IS NOT NULL AND project_id NOT IN (SELECT id FROM projects)`,
            tolerate: CODES.UNDEFINED_TABLE,
            reden: 'projects table may not exist yet on a cold boot',
        },
        // A template filed into a Solution (D21; functions in document/solutionTemplates.js).
        `ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS solution_project_id TEXT`,
        `CREATE INDEX IF NOT EXISTS idx_studio_documents_solution ON studio_documents(solution_project_id) WHERE solution_project_id IS NOT NULL`,
        // Version rows describe their making (documentVersions.js), and a
        // document remembers who changed it last.
        ...versions.VERSION_DDL,
        ...documentPictures.PICTURES_DDL,
        ...libraryFileModule.FILES_DDL,
    ]);
    // Claim to be initialised only when the column really exists: every read
    // below names it, and a memo resolved over a half-migrated table would
    // fail each of them until a restart.
    if (ddl.failures.length > 0) {
        throw new Error(`${ddl.failures.length} document migration(s) failed; retrying on the next call`);
    }
    // Complete legacy history during migration. Later reads must never mutate a
    // pinned version. resolvedHouseStyleCss records the house style a version
    // saw; renders read the organisation's current one and use this copy only
    // as a fallback (core/documents/renderFilledDocument.js houseStyleCssFor).
    let afterId = '';
    for (;;) {
        const revisions = await getAll(`SELECT v.id, v.body_html, v.css, v.snapshot,
                b.snapshot AS baseline, d.organization_id
            FROM studio_document_versions v
            JOIN studio_documents d ON d.id = v.document_id
            JOIN studio_document_versions b ON b.id = d.baseline_version_id
            WHERE v.id > $1 AND NOT (COALESCE(v.snapshot, '{}'::jsonb) ? '_bfenc') AND (v.snapshot IS NULL OR NOT (COALESCE(v.snapshot->'settings','{}'::jsonb) ? 'resolvedHouseStyleCss'))
            ORDER BY v.id LIMIT 100`, [afterId]);
        if (!revisions.length) break;
        for (const revision of revisions) {
            const snapshot = { ...(revision.snapshot || revision.baseline), bodyHtml: revision.body_html, css: revision.css, versionId: revision.id };
            snapshot.settings = { ...snapshot.settings, resolvedHouseStyleCss: await houseStyleCssFor(snapshot, revision.organization_id) };
            await run(`UPDATE studio_document_versions SET snapshot = $2::jsonb WHERE id = $1
                AND (snapshot IS NULL OR NOT (COALESCE(snapshot->'settings','{}'::jsonb) ? 'resolvedHouseStyleCss'))`, [revision.id, JSON.stringify(snapshot)]);
        }
        afterId = revisions.at(-1).id;
    }
    await exec(`UPDATE studio_documents d SET settings = COALESCE(d.settings,'{}'::jsonb)
            || jsonb_build_object('resolvedHouseStyleCss',v.snapshot->'settings'->'resolvedHouseStyleCss')
        FROM studio_document_versions v WHERE v.id = d.version_id
            AND NOT (COALESCE(d.settings,'{}'::jsonb) ? 'resolvedHouseStyleCss')`);
});

// Kick init off at require time — migrateDb.js and boot both depend on it.

const { mapRow, mapListRow, mapProjectCard } = require('./document/rowMappers');
const { librarySearch } = require('./documentSearch');

/**
 * Refuse oversized slot content rather than truncating it (core/documents/pictures/sizeCheck.mts). A designed
 * document's pictures are taken out first (document/documentPictures.mts), so its limit counts the markup only.
 * @param {{ bodyHtml?: string, css?: string }} slots @param {unknown} [docType]
 */
function assertWithinCaps(slots, docType) {
    documentPictures.assertSlotSizes(slots, { picturesApart: docType === undefined || documentPictures.holdsPictures(docType) });
}
const pictures = documentPictures.makeDocumentPictures({ getDocument: (id, userId) => getDocument(id, userId) });

// ── CRUD ─────────────────────────────────────────────────────────────

function actor(context) { return typeof context === 'string' ? { userId: context } : context; }
const { normalizeContract, getContract } = require('../core/documents/documentContract');
const failure = (message, status = 422, errorClass = 'document_invalid') => Object.assign(new Error(message), { status, errorClass });
function metadata(input) {
    if (input.settings != null && (typeof input.settings !== 'object' || Array.isArray(input.settings))) throw failure('Settings must be an object');
    input.settings ||= {};
    if (!['document', 'template', 'section'].includes(input.kind || 'document')) throw failure('Invalid document kind');
    if (!['private', 'team'].includes(input.visibility || 'private')) throw failure('Invalid visibility');
    if (input.visibility === 'team' && input.kind === 'document') throw failure('Only templates and sections can be shared');
    if (normaliseType(input.docType) === FILE_DOC_TYPE) throw failure('A file is added to Documents by uploading it.', 422, 'document_type_fixed');
    if (input.settings?.contract) input.settings.contract = normalizeContract(input.settings.contract);
    if (input.kind !== 'document' && input.settings) {
        input.settings = { ...input.settings }; delete input.settings.sampleValues; delete input.settings.sectionOverrides;
    }
    const isDeck = normaliseType(input.docType) === DECK_DOC_TYPE;
    if (isDeck) {
        // The per-deck look is validated the way an automation's overrides are: an
        // unknown key or a bad colour is dropped, never an error, and '' means
        // "as the house style has it" — so only real choices are stored.
        const { normaliseDeckOverrides } = require('../core/documents/deckThemeOptions');
        input.settings = { ...input.settings, deck: normaliseDeckOverrides(input.settings.deck) };
        if (input.kind === 'section') throw failure('A presentation cannot be a reusable section');
    }
    if (normaliseType(input.docType) === SHEET_DOC_TYPE) applySheetRules(input, failure);
    const cap = isDeck ? MAX_DECK_SETTINGS_BYTES : MAX_SETTINGS_BYTES;
    if (Buffer.byteLength(JSON.stringify(input.settings || {})) > cap) throw failure(`Document settings exceed ${Math.round(cap / 1024)} KB`);
    input.categories = normaliseCategories(input.categories);
    return input;
}
/** At most 30 distinct, trimmed categories of at most 80 characters. */
function normaliseCategories(list) {
    return [...new Set((Array.isArray(list) ? list : []).map(x => String(x).trim().slice(0, 80)).filter(Boolean))].slice(0, 30);
}
/**
 * Create a document. `input.projectId` files it into a project at birth; the
 * caller (routes/projects/content.js) has checked the creator's role on that
 * project, and this checks the one thing only the store knows: that the
 * document's organisation is the project's. An empty organisation on either
 * side matches only an equally empty one.
 */
async function createDocument(input) {
    await initDB();
    const d = metadata({ ...input });
    const id = crypto.randomUUID(); const versionId = crypto.randomUUID();
    const taken = await pictures.takeOut(id, d.userId, d, { docType: normaliseType(d.docType), fresh: true });
    Object.assign(d, taken.updates); assertWithinCaps(d, normaliseType(d.docType));
    // Verify membership even when a trusted caller supplies an organization.
    const owner = await getOne('SELECT "organizationId" FROM users WHERE id = $1', [d.userId]);
    let org = d.organizationId || owner?.organizationId || null;
    if (d.organizationId && owner?.organizationId !== d.organizationId) throw failure('Organization mismatch', 403);
    if (d.visibility === 'team' && !org) throw failure('Team libraries require an organization');
    const projectId = d.projectId || null;
    if (projectId) {
        if ((d.kind || 'document') !== 'document') throw failure('Only documents can be filed into a project, not templates or sections', 422);
        const project = await getOne('SELECT organization_id FROM projects WHERE id = $1', [projectId]);
        if (!project) throw failure('Project not found', 404, 'project_not_found');
        if (d.projectOrgChecked === true) {
            // The caller (projects/projectOrg.belongsToProjectOrg) has checked the creator belongs to the project's
            // organisation, which for an account whose organisation comes from a group is not the one on the account row.
            // The item then carries the organisation the project stores, which is what later filing compares on.
            org = project.organization_id || org;
        } else if ((project.organization_id || '') !== (org || '')) {
            throw failure('This project belongs to another organization', 409, 'project_org_mismatch');
        }
    }
    if (d.folderId) await assertFolder(d.folderId, d.userId);
    const docType = normaliseType(d.docType);
    const isPage = docType === PAGE_DOC_TYPE;
    const doc = { id, userId: d.userId, organizationId: org, name: d.name || 'Untitled document',
        docType, description: d.description || '',
        bodyHtml: isPage ? sanitizePageBody(d.bodyHtml) : (d.bodyHtml || ''), css: isPage ? '' : (d.css || ''),
        settings: sheetSettingsForCreate(d.settings, docType, input.sheetTableId, failure, { tabName: input.sheetTabName, locale: input.sheetLocale }), kind: d.kind || 'document', visibility: d.visibility || 'private',
        folderId: d.folderId || null, categories: d.categories, versionId, baselineVersionId: versionId };
    doc.settings = { ...doc.settings, resolvedHouseStyleCss: await houseStyleCssFor(doc,org) };
    return withTransaction(async client => {
        const resource = { ...contentCrypto.resourceOfDocument(doc), projectId };
        const stored = await contentCrypto.sealFields({ body_html: doc.bodyHtml, css: doc.css, settings: doc.settings }, resource, contentCrypto.DOCUMENT_FIELDS);
        await client.query(`INSERT INTO studio_documents
            (id,user_id,organization_id,name,doc_type,description,body_html,css,settings,kind,visibility,folder_id,categories,version_id,baseline_version_id,project_id,updated_by)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,$15,$2)`,
        [id,d.userId,org,doc.name,doc.docType,doc.description,stored.body_html,stored.css,JSON.stringify(stored.settings),doc.kind,doc.visibility,doc.folderId,JSON.stringify(doc.categories),versionId,projectId]);
        if (docType === SHEET_DOC_TYPE) await require('./lib/sheetCrypto').attach(client, doc);
        await pictures.keep(client, { ...doc, projectId }, taken.taken);
        await versions.writeRevision(client, { ...doc, projectId }, { summary: 'Created', source: 'created', actorId: d.userId });
        const { rows } = await client.query('SELECT * FROM studio_documents WHERE id = $1', [id]);
        return { ...(rows[0] ? mapRow(rows[0]) : { ...doc, projectId }), ...(taken.taken?.facts ? { pictures: taken.taken.facts } : {}) };
    });
}
function accessSql(alias = 'd', write = false) {
    const sharing = write ? '' : ` OR (${alias}.archived = false AND ${sharingSql(alias)})`;
    return `(((${alias}.user_id = $2 AND (${alias}.organization_id IS NULL OR ${alias}.organization_id = (SELECT "organizationId" FROM users WHERE id = $2))) OR (${alias}.visibility = 'team' AND ${alias}.sharing_audience IS NULL AND ${alias}.kind IN ('template','section')
        AND ${alias}.organization_id = (SELECT "organizationId" FROM users WHERE id = $2)${write ? ' AND $3::boolean' : ''}))${sharing})`;
}
// A document a project member may see: filed, a plain document (templates and
// sections have their own team sharing and are never project content), and not
// archived by its owner.
// What a library row reads, in the order notebookLibrary.notebookBranchSql
// answers them, so the two halves of the library UNION line up.
const LIBRARY_COLUMNS = `d.id, d.user_id, d.name, d.doc_type, d.description, d.kind, ${visibilitySql('d')} AS visibility, d.folder_id, d.categories,
    d.version_id, OCTET_LENGTH(d.body_html) AS html_size, d.project_id, d.updated_by, d.archived, d.created_at, d.updated_at,
    NULL::int AS source_count, d.solution_project_id, ${audienceSql('d')} AS audience`;
const LIBRARY_ORDERS = { updated: 'u.updated_at DESC, u.id', oldest: 'u.updated_at ASC, u.id', created: 'u.created_at DESC, u.id', name: 'LOWER(u.name) ASC, u.id' };
const PROJECT_DOCUMENT_SQL = `d.project_id IS NOT NULL AND d.kind = 'document' AND d.archived = false`;

/**
 * Read a document the caller may see: their own, a team template or section
 * of their organisation, or a document filed into a project they are a member
 * of (any role). The last one carries `projectRole`, which is what the caller
 * may do with it: 'viewer' reads, 'editor' and 'owner' also edit.
 *
 * The owner path stays one indexed query; the project path is a second read,
 * taken only when the first finds nothing.
 */
/** @returns {ReturnType<typeof readDocument>} */
async function getDocument(documentId, context) { const doc = await readDocument(documentId, context); return doc?.docType === FILE_DOC_TYPE ? { ...doc, ...await libraryFiles.fileFactsOf(doc.id) } : doc; }
async function readDocument(documentId, context) {
    await initDB(); const a = actor(context);
    const own = await getOne(`SELECT d.* FROM studio_documents d WHERE d.id = $1 AND ${accessSql()}`, [documentId, a.userId]);
    if (own) {
        const doc = mapRow(own);
        if (own.user_id === a.userId || (own.visibility === 'team' && own.sharing_audience === null)) return doc;
        const role = own.project_id ? await projectRoleOf(a.userId, own.project_id) : null;
        return { ...doc, ...(role ? { projectRole: role } : {}), sharingRole: canEditAs(role) || (own.sharing_access === 'edit' && own.archived === false && await getOne(`SELECT 1 AS ok FROM studio_documents d WHERE d.id = $1 AND ${editSharingSql('d')}`, [documentId, a.userId])) ? 'editor' : 'viewer' };
    }
    if (!documentId || !a?.userId) return null;
    const filed = await getOne(`SELECT d.id, d.project_id FROM studio_documents d WHERE d.id = $1 AND ${PROJECT_DOCUMENT_SQL}`, [documentId]);
    if (!filed) return null;
    const role = await projectRoleOf(a.userId, filed.project_id);
    if (!role) return null;
    const shared = await getOne(`SELECT d.* FROM studio_documents d WHERE d.id = $1 AND d.project_id = $2 AND ${PROJECT_DOCUMENT_SQL}`, [documentId, filed.project_id]);
    if (!shared) return null;
    return { ...mapRow(shared), projectRole: role };
}
async function getDocumentVersion(documentId, context, versionId) {
    const doc = await getDocument(documentId, context);
    if (!doc) return null;
    const id = versionId || doc.baselineVersionId || doc.versionId;
    const v = await getOne('SELECT * FROM studio_document_versions WHERE id = $1 AND document_id = $2', [id, documentId]);
    if (!v) return null;
    const snapshot = typeof v.snapshot === 'string' ? JSON.parse(v.snapshot) : v.snapshot;
    // A revision is the document's CONTENT at that time; where the document is
    // filed now is today's fact, never the one frozen into an old snapshot.
    return { ...doc, ...(snapshot || { bodyHtml: v.body_html, css: v.css }), versionId: id, projectId: doc.projectId, sharingRole: doc.sharingRole, projectRole: doc.projectRole };
}
/** One page of the list and the count of all; sorted by name over files, sealed names are opened to sort (libraryFileList). */
async function listPage(from, params, offsetAt, sort, files) {
    const byName = sort === 'name' && files ? await libraryFiles.sealedNamePage({ from, params: params.slice(1, -1), limit: params[0], offset: params[params.length - 1] }) : null;
    if (byName) return { rows: byName.rows, total: byName.total, sortCut: byName.cut === true };
    const rows = await getAll(`SELECT u.*, COUNT(*) OVER() AS total_count FROM (${from}) u
        ORDER BY ${LIBRARY_ORDERS[sort] || LIBRARY_ORDERS.updated} LIMIT $1 OFFSET ${offsetAt}`, params);
    if (rows.length || !(Number(params[params.length - 1]) > 0)) return { rows, total: rows[0] ? Number(rows[0].total_count) || 0 : 0, sortCut: false };
    // An offset past the end answers no rows and so no window count: ask once, $1 (the page size) passed as null so the filters keep their numbers.
    const count = await getOne(`SELECT COUNT(*)::int AS n FROM (${from}) u WHERE $1::int IS NULL`, [null, ...params.slice(1, -1)]);
    return { rows, total: Number(count?.n) || 0, sortCut: false };
}
/**
 * The library list, one page of it, and how many there are in all.
 *
 * `archived: true` lists what the caller archived themselves (their own
 * documents only), which is where "restore" is offered; otherwise archived
 * documents are left out.
 */
async function listDocumentsPage(context, options = {}) {
    await initDB(); const a = actor(context);
    const { limit = 50, offset = 0, query = '', kind, visibility, folderId, category, sort } = options;
    const archived = options.archived === true;
    const params = [null, a.userId];
    const bind = (value) => { params.push(value); return '$' + params.length; };
    const where = archived ? [accessSql(), 'd.archived = true', 'd.user_id = $2'] : [accessSql(), 'd.archived = false'];
    // The filters a notebook row answers too, by placeholder (notebookLibrary).
    const shared = { query: '', folder: /** @type {string | null} */ (null), folderSet: folderId !== undefined, category: '', visibility, archived, place: /** @type {string | undefined} */ (undefined) };
    const search = librarySearch(query, options.onlyFillable === true, bind);
    // Files only for a reader that asks for them (`includeFiles`); a sealed file's name is matched by opening it.
    const sealed = options.includeFiles === true && search.phrase ? await libraryFiles.sealedTitleMatches(a.userId, String(query).slice(0, 200), { archived }) : { ids: [], cut: false };
    if (sealed.ids.length) search.clauses[0] = `(${search.clauses[0]} OR d.id = ANY(${bind(sealed.ids)}::text[]))`;
    where.push(...search.clauses, options.includeFiles === true ? 'd.hidden_from_list = false' : `d.hidden_from_list = false AND d.doc_type <> '${FILE_DOC_TYPE}'`);
    if (options.family) where.push(require('./document/libraryFileList.mts').familyClause(options.family, bind));
    shared.query = search.phrase;
    shared.place = options.mine ? 'mine' : options.place;
    where.push(...require('./document/libraryPlace.mts').placeClauses('d', shared.place)); // whose and where
    if (kind) where.push(`d.kind = ${bind(kind)}`);
    else if (options.onlyFillable) where.push("d.kind != 'section'");
    if (options.onlyFillable) where.push(`d.doc_type <> ${bind(SHEET_DOC_TYPE)}`); // nothing in a sheet is filled in
    // `docType` narrows to one type; 'designed' is every document written in
    // the frame, so neither a presentation nor a page. 'notebook' is no
    // studio_documents type: only notebook rows answer it.
    if (options.docType === DESIGNED_FILTER) {
        where.push(`d.doc_type <> ${bind(DECK_DOC_TYPE)}`, `d.doc_type <> ${bind(PAGE_DOC_TYPE)}`, `d.doc_type <> ${bind(SHEET_DOC_TYPE)}`);
    } else if (options.docType === notebookLibrary.NOTEBOOK_DOC_TYPE) where.push('false');
    else if (options.docType && DOC_TYPES.includes(options.docType)) where.push(`d.doc_type = ${bind(options.docType)}`);
    // private | team (shared with anybody) | restricted (some people) | organisation (everyone).
    if (visibility) where.push(audienceFilterSql(audienceSql('d'), visibility));
    if (shared.folderSet) {
        if (folderId) shared.folder = bind(folderId);
        where.push(folderId ? `d.folder_id = ${shared.folder}` : 'd.folder_id IS NULL');
    }
    if (category) {
        shared.category = bind(JSON.stringify([category]));
        where.push(`d.categories @> ${shared.category}::jsonb`);
    }
    // Notebooks join only for a reader the route let through the notebook gates, where the filters leave room for one.
    const withNotebooks = options.includeNotebooks === true && !options.family && notebookLibrary.listsNotebooks({ ...options, archived });
    if (withNotebooks) await notebookLibrary.ready();
    const from = require('./document/libraryPeriod.mts').sinceSql(`SELECT ${LIBRARY_COLUMNS} FROM studio_documents d WHERE ${where.join(' AND ')}`
        + (withNotebooks ? ` UNION ALL ${notebookLibrary.notebookBranchSql(shared)}` : ''), options.updatedAfter, bind);
    params[0] = Math.min(Math.max(Number(limit) || 50, 1), 200); const offsetAt = bind(Math.max(Number(offset) || 0, 0));
    const { rows, total, sortCut } = await listPage(from, params, offsetAt, sort, options.includeFiles === true);
    // `managed`: a template a Solution stage manages, whose archive the server refuses (document/libraryManaged.mts).
    /** @type {Array<NonNullable<ReturnType<typeof mapListRow>>>} */
    const listed = await libraryFiles.decorateList(rows.map(mapListRow));
    return { documents: await require('./document/libraryManaged.mts').withManagedFlag(getAll, listed), total, searchCut: sealed.cut, sortCut }; // searchCut / sortCut: not every sealed name was opened
}
async function listDocuments(context, options = {}) {
    return (await listDocumentsPage(context, options)).documents;
}
async function listTemplates(context, options = {}) {
    const list = await listDocuments(context, { ...options, onlyFillable:true });
    return Promise.all(list.filter(d => d.kind !== 'section').map(async d => {
        const doc = await getDocument(d.id, context);
        return { ...d, ...getContract(doc), placeholders: getContract(doc).placeholders };
    }));
}
// What only the document's OWNER may change, also on a project document: its
// kind and sharing, and where it sits in their own library.
const OWNER_ONLY_KEYS = Object.freeze(['kind', 'visibility', 'folderId', 'categories']);
const CONTENT_KEYS = Object.freeze(['name','docType','description','bodyHtml','css','settings','kind','visibility','folderId','categories']);
// Where a document sits in its owner's library: filing, not editing (fileDocument).
const FILING_KEYS = Object.freeze(['folderId', 'categories']);

/** Whether `updates` only files the document (a folder, categories) and changes nothing in it. */
function isFilingOnly(updates) {
    if (!updates || typeof updates !== 'object') return false;
    return FILING_KEYS.some(k => updates[k] !== undefined)
        && CONTENT_KEYS.every(k => FILING_KEYS.includes(k) || updates[k] === undefined);
}

/**
 * The project through which `userId` may EDIT this document, or null: the
 * document is filed there and the caller is an editor or the owner of it.
 */
async function editableProjectOf(documentId, userId) {
    if (!documentId || !userId) return null;
    const row = await getOne(`SELECT d.project_id FROM studio_documents d WHERE d.id = $1 AND ${PROJECT_DOCUMENT_SQL}`, [documentId]);
    if (!row) return null;
    return canEditAs(await projectRoleOf(userId, row.project_id)) ? row.project_id : null;
}

/**
 * Lock a document for a write by `a`, inside `client`'s transaction: the owner
 * (and an org admin, for a team template or section), or an editor of the
 * project it is filed in. Null for everybody else, a project viewer included.
 * A template a Solution stage manages is refused (solutionTemplates.guardManagedLock).
 *
 * @returns {Promise<{ row: any, asMember: boolean } | null>}
 */
async function lockForWrite(client, documentId, a) {
    let { rows } = await client.query(`SELECT d.* FROM studio_documents d WHERE d.id = $1 AND ${accessSql('d', true)} FOR UPDATE`, [documentId,a.userId,a.isAdmin === true]);
    if (rows[0]) return solutionTemplates.guardManagedLock(client, { row: rows[0], asMember: false }, a);
    // A reader the owner shared the document with for editing: content only, like a project editor.
    ({ rows } = await client.query(`SELECT d.* FROM studio_documents d WHERE d.id = $1 AND d.archived = false AND ${editSharingSql('d')} FOR UPDATE`, [documentId, a.userId]));
    if (rows[0]) return solutionTemplates.guardManagedLock(client, { row: rows[0], asMember: true }, a);
    const projectId = await editableProjectOf(documentId, a.userId);
    if (!projectId) return null;
    // Locked again ON that project: a removal from the project between the
    // role check and here must not leave the edit going through.
    ({ rows } = await client.query(`SELECT d.* FROM studio_documents d WHERE d.id = $1 AND d.project_id = $2 AND ${PROJECT_DOCUMENT_SQL} FOR UPDATE`, [documentId, projectId]));
    return rows[0] ? solutionTemplates.guardManagedLock(client, { row: rows[0], asMember: true }, a) : null;
}

// A save made from a revision that is no longer the newest: merged or refused, in document/staleMerge.mts.
const { mergeStale, keepSentBody } = require('./document/staleMerge.mts').makeStaleMerge({ failure, contentKeys: CONTENT_KEYS, sanitizePageBody, pageDocType: PAGE_DOC_TYPE });

/**
 * Change a document. The owner (and an org admin, for a team template or
 * section) as before; and a project EDITOR on a document filed into their
 * project, for its content — never its kind, sharing or library place. A
 * project viewer gets null, like a stranger.
 *
 * `updates` may also say how the revision it writes came about (the routes
 * and tools decide; a client never does): `source` (documentVersions
 * VERSION_SOURCES, 'autosave' by default), `contributors`, `summary`,
 * `restoredFrom`; and `mergeWith` for a stale body save (see mergeStale).
 * The answer carries `merge` when a stale save was merged.
 *
 * `options` is for server code only, never filled from a request body:
 * `tabsChangedByServer` lets a caller that made or dropped a spreadsheet's
 * tables itself add or remove tabs (stores/lib/sheetDocument.keepSheetOnUpdate);
 * `strictPictures` refuses a picture the writer may not use (document/documentPictures.mts).
 *
 * @param {{ tabsChangedByServer?: boolean, strictPictures?: boolean }} [options]
 */
async function updateDocument(documentId, context, updates = {}, options = {}) {
    if (isFilingOnly(updates)) return fileDocument(documentId, context, updates);
    await initDB(); const a = actor(context);
    const taken = await pictures.takeOut(documentId, a.userId, updates, { strict: options.strictPictures === true });
    updates = taken.updates; assertWithinCaps(updates, taken.docType);
    return withTransaction(async client => {
        // Order-independent (jsonb returns its own key order): a resent, unchanged settings object is no change.
        const changedKeysOf = (row) => managedParts.changedKeysOf(mapRow(row), Object.fromEntries(CONTENT_KEYS.map(k => [k, updates[k]])));
        const locked = await lockForWrite(client, documentId, { ...a, changedKeysOf });
        if (!locked) return null;
        const { asMember } = locked;
        const current = mapRow(locked.row);
        if (current.docType === FILE_DOC_TYPE) return libraryFiles.patchFromDocument(client, locked, a, updates, current);
        let merge = null;
        const sentHtml = updates.bodyHtml;
        if (updates.expectedVersionId && updates.expectedVersionId !== current.versionId) {
            const merged = await mergeStale(client, current, updates);
            updates = { ...updates, bodyHtml: merged.bodyHtml };
            merge = merged.merge;
        }
        const next = metadata({ ...current, ...Object.fromEntries(CONTENT_KEYS.filter(k => updates[k] !== undefined).map(k => [k,updates[k]])) });
        if (asMember && OWNER_ONLY_KEYS.some(k => JSON.stringify(current[k]) !== JSON.stringify(next[k]))) {
            throw failure('Only the owner of this document can change its type, sharing, folder or categories', 403, 'document_owner_only');
        }
        const wasPage = current.docType === PAGE_DOC_TYPE;
        if (wasPage !== (normaliseType(next.docType) === PAGE_DOC_TYPE)) {
            throw failure('A page stays a page, and a designed document cannot become one. Make a new page instead.', 422, 'document_type_fixed');
        }
        keepSheetOnUpdate(current, next, normaliseType(next.docType), failure, options);
        if (wasPage) { next.bodyHtml = sanitizePageBody(next.bodyHtml); next.css = ''; }
        // A page edited live: its body is the live state's (lib/coEditGuard.js), never this save's.
        if (wasPage && next.bodyHtml !== current.bodyHtml && await isCoEdited(client, 'document', documentId)) {
            throw failure('This page is being edited live. Join in to keep editing; your text was not saved over it.', 409, 'document_live');
        }
        if (!Object.hasOwn(next.settings,'resolvedHouseStyleCss') && typeof current.settings.resolvedHouseStyleCss === 'string') {
            next.settings = {...next.settings,resolvedHouseStyleCss:current.settings.resolvedHouseStyleCss};
        }
        if (next.settings.houseStyle !== current.settings.houseStyle) { next.settings = { ...next.settings }; delete next.settings.resolvedHouseStyleCss; }
        if (next.visibility === 'team' && !current.organizationId) throw failure('Team libraries require an organization');
        if (next.folderId) await assertFolder(next.folderId, current.userId);
        if (CONTENT_KEYS.every(k => JSON.stringify(current[k]) === JSON.stringify(next[k]))) return merge ? { ...current, merge } : current;
        next.settings = { ...next.settings, resolvedHouseStyleCss: await houseStyleCssFor(next, next.organizationId) };
        if (updates.source === 'restore') await writePreRestore(client, current, a.userId);
        next.versionId = crypto.randomUUID();
        const visibilityChanged = next.visibility !== current.visibility;
        if (visibilityChanged) next.sharing = { audience: next.visibility === 'team' ? 'organisation' : 'private', sharedGroups: [], sharedUserIds: [] };
        const stored = await contentCrypto.sealFields({ body_html: next.bodyHtml, css: next.css, settings: next.settings }, contentCrypto.resourceOfDocument(next), contentCrypto.DOCUMENT_FIELDS);
        const result = await client.query(`UPDATE studio_documents SET name=$2,doc_type=$3,description=$4,body_html=$5,css=$6,settings=$7,
            kind=$8,visibility=$9,folder_id=$10,categories=$11,version_id=$12,updated_by=$13,updated_at=NOW(),
            sharing_audience = CASE WHEN $14 THEN NULL ELSE sharing_audience END,
            shared_groups = CASE WHEN $14 THEN '[]'::jsonb ELSE shared_groups END,
            shared_user_ids = CASE WHEN $14 THEN '[]'::jsonb ELSE shared_user_ids END WHERE id=$1 RETURNING *`,
        [documentId,String(next.name).slice(0,200),normaliseType(next.docType),String(next.description).slice(0,2000),stored.body_html,stored.css,JSON.stringify(stored.settings),next.kind,next.visibility,next.folderId,JSON.stringify(next.categories),next.versionId,a.userId || null,visibilityChanged]);
        let saved = mapRow(result.rows[0]);
        if (visibilityChanged) {
            await require('./lib/documentSharingCrypto').transition(client, 'document', result.rows[0], next.sharing.audience);
            saved = mapRow((await client.query('SELECT * FROM studio_documents WHERE id = $1', [documentId])).rows[0]);
        }
        if (saved.docType === SHEET_DOC_TYPE) await require('./lib/sheetCrypto').attach(client, saved);
        await pictures.keep(client, saved, taken.taken);
        if (merge) merge = await keepSentBody(client, saved, sentHtml, merge, a.userId || null);
        await versions.writeRevision(client, saved, {
            summary: updates.summary || (merge ? 'Merged with changes made meanwhile' : 'Edited'),
            source: updates.source || 'autosave', actorId: a.userId || null,
            contributors: updates.contributors, restoredFrom: updates.restoredFrom || null,
        }, current);
        return { ...saved, ...(merge ? { merge } : {}), ...(taken.taken?.facts ? { pictures: taken.taken.facts } : {}) };
    });
}

/**
 * File a document in its owner's library: a folder (null for the root) and/or
 * categories. Filing is not an edit (as for a notebook, notebookLibrary.setNotebookFiling):
 * no revision check, no new revision, and the version, `updated_at` and
 * `updated_by` stay as they were. The owner's act only (an org admin's too, for
 * a team template or section): a project or sharing editor is refused, as for
 * every owner-only key. Null when the caller may not change the document.
 *
 * @param {string} documentId
 * @param {string | { userId: string, isAdmin?: boolean }} context
 * @param {{ folderId?: string|null, categories?: unknown }} filing
 */
async function fileDocument(documentId, context, filing) {
    await initDB(); const a = actor(context);
    const sent = Object.fromEntries(FILING_KEYS.filter(k => filing[k] !== undefined).map(k => [k, filing[k]]));
    return withTransaction(async client => {
        const changedKeysOf = (row) => managedParts.changedKeysOf(mapRow(row), sent);
        const locked = await lockForWrite(client, documentId, { ...a, changedKeysOf });
        if (!locked) return null;
        const current = mapRow(locked.row);
        const next = {
            folderId: 'folderId' in sent ? sent.folderId || null : current.folderId,
            categories: 'categories' in sent ? normaliseCategories(sent.categories) : current.categories,
        };
        if (FILING_KEYS.every(k => JSON.stringify(current[k]) === JSON.stringify(next[k]))) return current;
        if (locked.asMember) throw failure('Only the owner of this document can change its type, sharing, folder or categories', 403, 'document_owner_only');
        if (next.folderId) await assertFolder(next.folderId, current.userId);
        const { rows } = await client.query(`UPDATE studio_documents SET folder_id = $2, categories = $3, copy_of = CASE WHEN copy_of LIKE 'blank:%' THEN NULL ELSE copy_of END WHERE id = $1 RETURNING *`,
            [documentId, next.folderId, JSON.stringify(next.categories)]);
        return mapRow(rows[0]);
    });
}

/**
 * Before a restore replaces the document, make sure the state it replaces is
 * a version of its own. Every save writes one, so this only adds a row when
 * the document moved on without one (a page edited live, whose body is
 * materialised between checkpoints); an identical state is not written twice.
 */
async function writePreRestore(client, current, actorId) {
    const head = await versions.headRow(client, current.id, current.versionId);
    if (head && head.content_hash === versions.contentHash(current)) return;
    const snapshot = { ...current, versionId: crypto.randomUUID() };
    await versions.writeRevision(client, snapshot, { summary: 'Before restore', source: 'pre_restore', actorId }, current);
}
/**
 * Archive a document. OWNER-ONLY (plus an org admin for a team template or
 * section), also when it is filed into a project: editing is the
 * collaboration, removing a colleague's work is not. A project owner who wants
 * it out of the project takes it out (detachDocumentFromProject) instead.
 */
async function deleteDocument(documentId, context) {
    await initDB(); const a = actor(context); const params = [documentId,a.userId,a.isAdmin === true];
    // Access first: someone who may not archive it gets the same "not found" as always, never a managed_part naming its Solution.
    if (!await getOne(`SELECT d.id FROM studio_documents d WHERE d.id = $1 AND ${accessSql('d', true)}`, params)) return false;
    await solutionTemplates.assertTemplateWrite(documentId, ['archived']);
    const result = await run(`UPDATE studio_documents d SET archived = true WHERE d.id = $1 AND ${accessSql('d', true)}`, params);
    return (result?.rowCount || 0) > 0;
}
async function assertFolder(id, userId) {
    if (!await getOne('SELECT id FROM studio_document_folders WHERE id = $1 AND user_id = $2', [id,userId])) throw failure('Folder not found',404);
}
async function listFolders(userId) { await initDB(); return getAll('SELECT id, name, parent_id AS "parentId" FROM studio_document_folders WHERE user_id = $1 ORDER BY name', [userId]); }
async function createFolder(userId, name, parentId = null) {
    await initDB(); if (!String(name || '').trim()) throw failure('Folder name is required');
    if (parentId) await assertFolder(parentId,userId);
    const id = crypto.randomUUID();
    await run('INSERT INTO studio_document_folders(id,user_id,name,parent_id) VALUES ($1,$2,$3,$4)', [id,userId,String(name).trim().slice(0,200),parentId]);
    return { id, name, parentId };
}
async function deleteFolder(userId, id) {
    await initDB();
    return withTransaction(async client => {
        const { rows } = await client.query('SELECT * FROM studio_document_folders WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId]);
        if (!rows[0]) throw failure('Folder not found',404);
        await client.query('UPDATE studio_documents SET folder_id=$2 WHERE folder_id=$1 AND user_id=$3',[id,rows[0].parent_id,userId]);
        await notebookLibrary.reparentNotebooks(client, userId, id, rows[0].parent_id);
        await client.query('UPDATE studio_document_folders SET parent_id=$2 WHERE parent_id=$1 AND user_id=$3',[id,rows[0].parent_id,userId]);
        await client.query('DELETE FROM studio_document_folders WHERE id=$1 AND user_id=$2',[id,userId]);
    });
}

// ── Project membership ───────────────────────────────────────────────
//
// Filing into a project, taking out, the project's cards and counts: in
// document/projectDocuments.mts, over this store's database wrappers.

const projectDocuments = require('./document/projectDocuments.mts').makeProjectDocuments({
    initDB, run, getAll, withTransaction, mapProjectCard, projectDocumentSql: PROJECT_DOCUMENT_SQL,
    transitionSharing: (/** @type {import('./lib/documentCrypto').QueryClient} */ client, row, audience) => require('./lib/documentSharingCrypto').transition(client, 'document', row, audience),
});
const { setDocumentProject, detachDocumentFromProject, countProjectDocuments, clearProjectFromDocuments } = projectDocuments;
/** A project's cards show a file's title (a sealed file keeps it out of the name column). @param {string} projectId @param {{ limit?: number, offset?: number }} [page] */
const listProjectDocuments = async (projectId, page) => libraryFiles.decorateList(await projectDocuments.listProjectDocuments(projectId, page));
// Files in the library (document/libraryFiles.mts), over this store's read rule and write lock.
const libraryFiles = libraryFileModule.makeLibraryFiles({ initDB, getDocument: readDocument, lockForWrite, withTransaction, getAll, rawGetAll: require('../db').getAll,
    accessSql: (alias) => accessSql(alias), assertFolder, failure });

const libraryExtras = require('./document/libraryExtras.mts').makeLibraryExtras({ initDB, run, getAll, getOne, accessSql: () => accessSql(), notebooksReady: () => notebookLibrary.ready() });

// ── Search in the text ───────────────────────────────────────────────
//
// The one search (routes/globalSearch.mts) looks inside bodies: in
// document/bodySearch.mts, over the library's read rule, opening each sealed
// body on its own so one that will not open is skipped, not fatal.

const { searchDocumentBodies } = require('./document/bodySearch.mts').makeBodySearch({
    initDB, getAll: require('../db').getAll, openRow: contentCrypto.openRow, accessSql: (/** @type {string} */ alias) => accessSql(alias), sheetDocType: SHEET_DOC_TYPE,
});

// ── Versions ─────────────────────────────────────────────────────────
//
// The history API and the live co-editing hooks live in documentHistory.js,
// built here over this store's own access rules.

// A picture only pruned or deleted revisions placed goes with them (document/documentPictures.mts).
const withoutOrphans = (fn) => async (documentId, ...rest) => {
    const removed = await fn(documentId, ...rest);
    if (removed) await documentPictures.pruneOrphanPictures(getAll, documentId);
    return removed;
};
const history = require('./documentHistory').makeDocumentHistory({
    initDB, withTransaction, getAll, getOne, run, getDocument, getDocumentVersion, updateDocument, lockForWrite,
    mapRow, sanitizePageBody, assertWithinCaps: (slots) => assertWithinCaps(slots, PAGE_DOC_TYPE), failure, PAGE_DOC_TYPE,
});

/**
 * Bring an archived document back into the library. The same people who may
 * archive it: its owner, and an org admin for a team template or section.
 */
async function unarchiveDocument(documentId, context) {
    await initDB(); const a = actor(context);
    const result = await run(`UPDATE studio_documents d SET archived = false WHERE d.id = $1 AND d.archived = true AND ${accessSql('d', true)}`, [documentId,a.userId,a.isAdmin === true]);
    return (result?.rowCount || 0) > 0;
}

module.exports = {
    getDocumentVersion, listFolders, createFolder, deleteFolder, assertFolder,
    DOC_TYPES,
    DEFAULT_DOC_TYPE,
    DECK_DOC_TYPE,
    PAGE_DOC_TYPE,
    SHEET_DOC_TYPE,
    DESIGNED_FILTER,
    VERSION_SOURCES: versions.VERSION_SOURCES,
    MAX_SETTINGS_BYTES,
    MAX_DECK_SETTINGS_BYTES,
    MAX_HTML_BYTES,
    MAX_CSS_BYTES,
    initDB,
    createDocument,
    listDocuments,
    listDocumentsPage,
    listTemplates,
    getDocument,
    updateDocument,
    fileDocument,
    isFilingOnly,
    deleteDocument,
    unarchiveDocument,
    listVersions: history.listVersions,
    getVersion: history.getVersion,
    createNamedVersion: history.createNamedVersion,
    nameVersion: history.nameVersion,
    restoreVersion: history.restoreVersion,
    deleteVersion: withoutOrphans(history.deleteVersion),
    writeCollabBody: history.writeCollabBody,
    recordVersion: history.recordVersion,
    keepConflictCopy: history.keepConflictCopy,
    pruneVersions: withoutOrphans(history.pruneVersions),
    firstAuthorOf: history.firstAuthorOf,
    revisionSeqOf: history.revisionSeqOf,
    setDocumentProject,
    detachDocumentFromProject,
    listProjectDocuments,
    countProjectDocuments,
    clearProjectFromDocuments,
    searchDocumentBodies, ...libraryExtras, libraryFiles, FILE_DOC_TYPE,
    mapRow, assertWithinCaps, pictures,
    _test: { mapRow, mapListRow, mapProjectCard, normaliseType, assertWithinCaps, sanitizePageBody },
};

/**
 * @typedef {{ resolvedHouseStyleCss?: string, houseStyle?: boolean, contract?: unknown, deck?: unknown,
 *   sampleValues?: unknown, sectionOverrides?: unknown, [key: string]: unknown }} DocSettings
 * @typedef {{ userId?: string, isAdmin?: boolean }} DocActor
 * @typedef {string | DocActor} DocContext  a user id, or the actor with its admin flag
 * @typedef {{ id?: string, userId?: string, name?: string, docType?: string, description?: string, bodyHtml?: string,
 *   css?: string, settings?: DocSettings, organizationId?: string|null, kind?: string, visibility?: string,
 *   folderId?: string|null, categories?: string[], versionId?: string|null, baselineVersionId?: string|null,
 *   projectId?: string|null, projectOrgChecked?: boolean, sheetTableId?: string, sheetTabName?: string, sheetLocale?: string,
 *   sharing?: { audience: string, sharedGroups: string[], sharedUserIds: string[] } }} DocumentInput
 * @typedef {'name'|'docType'|'description'|'bodyHtml'|'css'|'settings'|'kind'|'visibility'|'folderId'|'categories'} ContentKey
 * @typedef {{ expectedVersionId?: string|null, mergeWith?: (base: string, mine: string, theirs: string) => MergeResult,
 *   source?: string, summary?: string, contributors?: unknown[], restoredFrom?: string|null } & Partial<Pick<DocumentInput, ContentKey>>} DocumentUpdates
 * @typedef {{ conflicts: number, html?: string, parts?: unknown, fromOthers?: unknown, othersOutsideSections?: unknown }} MergeResult
 * @typedef {import('pg').QueryResultRow} Row
 * @typedef {Omit<NonNullable<ReturnType<typeof mapRow>>, 'settings'> & { settings: DocSettings, projectRole?: string|null, sharingRole?: string }} DocumentView
 */
