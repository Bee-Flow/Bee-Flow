// @typecheck
/**
 * What the team chat's AI may DO, as opposed to say: a short allow-list of
 * things that belong to the project, carried out as the member who asked.
 *
 *   create_document   a page in the project (Markdown in, a rich-text page out), or a DESIGNED document
 *                     with its own HTML and CSS (an invoice, a letter, a report ...), or such a
 *                     document as a reusable TEMPLATE with {{fields}}
 *   create_notebook   a notebook in the project, optionally with a first text
 *
 *   list_project_items, read_project_item, edit_notebook, list_project_tasks
 *                     what the project already holds: find a notebook or document, read
 *                     it, and change a notebook in place (projects/chatItemTools.mts),
 *                     so an existing notebook is worked on, not made a second time
 *
 *   agent_search      a web search, run the way the administrator configured search
 *                     (the same tool and provider routing a normal chat uses); it
 *                     reads the web, and makes nothing
 *
 * That is the whole list. The AI has none of the tools a normal chat carries
 * for the person's other apps (mail, calendar, automations, web, knowledge bases
 * outside the project, memory, ...): they are not offered, and a call to a name
 * outside the list is refused before anything runs, whatever the model says.
 *
 * Each call is checked again when it runs, as the asker, because roles and
 * licences change during a model call: editor on the project, a container that
 * holds the kind, the asker's own organisation, and for a notebook the same
 * three gates a normal chat applies before it offers notebook tools (the
 * feature switch, the plan, the use_notebooks permission). Only the person who
 * asked is the actor: nothing an AI makes by itself (`auto`) is offered these
 * tools at all, since nobody asked. What is made belongs to the asker and is
 * filed in the project, exactly like "New document" and "New notebook" there.
 * The one exception is a template: the library keeps templates apart from a
 * project's documents (they are the person's or the organisation's to share), so
 * it is made in the asker's own library and the answer says where.
 *
 * What a create or an edit hands back gives the model ids and a link, never
 * the text it wrote.
 */

'use strict';

const log = require('../telemetry/log');
const { featureModule } = require('../core/featureModules');

const MAX_ITEMS_PER_ANSWER = 3;
// Room for a lookup, a read, an edit and the answer, with a retry to spare.
const MAX_ROUNDS = 6;
const NAME_MAX = 200;
const CONTENT_MAX = 60_000;
const HTML_MAX = 150_000;
const CSS_MAX = 50_000;
const DESIGNED_TYPES = Object.freeze(['document', 'invoice', 'quote', 'letter', 'report', 'security']);
const DESCRIPTION_MAX = 1000;

const { ITEM_TOOL_NAMES, ITEM_DEFINITIONS, makeProjectItemTools } = require('./chatItemTools.mts');
const { PROJECT_TEMPLATE_FILL_TOOL_NAMES, makeProjectTemplateFillTools } = require('./chatTemplateFillTools.mts');

const TOOL_NAMES = Object.freeze(['create_document', 'create_notebook', ...ITEM_TOOL_NAMES, ...PROJECT_TEMPLATE_FILL_TOOL_NAMES, 'agent_search']);
const SEARCH_TOOL = 'agent_search';
const MAX_SEARCHES = 4;
const QUERY_MAX = 300;
const SEARCH_RESULT_MAX = 24_000;

const DEFINITIONS = Object.freeze({
    create_document: {
        type: 'function',
        function: {
            name: 'create_document',
            description: 'Create a new document in THIS project, owned by the person who asked, and fill it completely in this one call. Returns { ok, kind, id, name, url }. Afterwards tell them it is made and where, in one or two sentences; do not repeat the content.\n\n'
                + 'format "page" (default): a rich-text page for writing. Put the whole text in `content` as Markdown.\n\n'
                + 'format "designed": a laid-out document that prints or goes out as a PDF (an invoice, quote, letter, report, certificate), with its own styling. Give the whole markup in `bodyHtml` and the whole stylesheet in `css`. bodyHtml is BODY MARKUP ONLY: no <html>, <head>, <body>, <style> or <script>. Use semantic markup with classes (<table class="lines">, <div class="totals">) and do all the layout and styling in `css`: set `@page { size: A4; margin: 18mm 16mm; }`, fonts, colours, a title block, tables with clear borders and spacing, a footer. Make it look finished and professional. The organisation\'s letterhead is applied automatically: colour your accents with var(--doc-accent), text with var(--doc-ink), quiet text with var(--doc-muted), and put <div class="doc-logo"></div> where the logo belongs. Write real content, not lorem ipsum.\n\n'
                + 'template true (only with format "designed"): make it a reusable TEMPLATE. Write the changeable parts as {{placeholders}} in bodyHtml, such as {{client_name}}, {{invoice_number}}, {{date}}; each becomes a field to fill in. Templates live in the person\'s document library, not in the project: say so.',
            parameters: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'The title of the document.' },
                    format: { type: 'string', enum: ['page', 'designed'], description: 'page: rich text from Markdown (default). designed: your own HTML and CSS.' },
                    content: { type: 'string', description: 'For a page: the text of the document, as Markdown.' },
                    docType: { type: 'string', enum: [...DESIGNED_TYPES], description: 'For a designed document: what kind it is (default document).' },
                    bodyHtml: { type: 'string', description: 'For a designed document: the body markup.' },
                    css: { type: 'string', description: 'For a designed document: the full stylesheet, including @page.' },
                    template: { type: 'boolean', description: 'For a designed document: make it a reusable template with {{placeholders}} (goes to the library).' },
                    useHouseStyle: { type: 'boolean', description: 'Leave out (true) unless the person explicitly wants it without the organisation\'s letterhead.' },
                },
                required: ['name'],
            },
        },
    },
    create_notebook: {
        type: 'function',
        function: {
            name: 'create_notebook',
            description: 'Create a new notebook in THIS project, owned by the person who asked. Use it when they ask for a notebook (a workspace for notes and sources). `content` is an optional first text as Markdown. Returns { ok, kind, id, name, url }. Afterwards, tell them it is made, in one or two sentences.',
            parameters: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'The name of the notebook.' },
                    description: { type: 'string', description: 'One line on what the notebook is for (optional).' },
                    content: { type: 'string', description: 'A first text for the notebook, as Markdown (optional).' },
                },
                required: ['name'],
            },
        },
    },
});

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Every dependency is a test seam whose default is the real module.
 * `recordCreated` writes one "created" entry in the project feed;
 * `searchDefinition` is the agent_search tool definition as a normal chat
 * offers it; `searchAvailable` says whether a web search is configured on this
 * installation; `runSearch` returns the search result text, through the
 * configured provider; `notebooksAllowed` is the switch, the plan and the
 * permission.
 *
 * @param {{
 *   getProjectRole?: (userId: string, projectId: string) => Promise<'owner'|'editor'|'viewer'|null>,
 *   getUser?: (id: string) => Promise<Parameters<typeof import('./projectOrg').itemOrgFor>[1]>,
 *   projectOrg?: Pick<typeof import('./projectOrg'), 'projectOrgOf'|'belongsToProjectOrg'|'itemOrgFor'>,
 *   documents?: Pick<typeof import('../stores/documentStore'), 'createDocument'>,
 *   notebooks?: {
 *     createNotebook: (input: Parameters<typeof import('../stores/notebookStore').createNotebook>[0]) => Promise<{ id: string, name?: string }>,
 *     updateNotebook: (id: string, userId: string, updates: { documentContent: string }) => Promise<unknown> },
 *   membership?: Pick<typeof import('./membership'), 'isAllowedIn'>,
 *   recordCreated?: (e: { projectId: string, itemType: string, itemId: string, actorId: string }) => Promise<unknown>,
 *   markdownToHtml?: (md: string) => string,
 *   searchDefinition?: () => import('../integrations/agentSearchTools').ToolDef,
 *   searchAvailable?: () => Promise<boolean>,
 *   runSearch?: (name: string, args: Record<string, unknown>) => Promise<unknown>,
 *   notebooksAllowed?: (p: { userId: string, orgId?: string|null, session?: unknown }) => Promise<boolean>,
 *   items?: Partial<import('./chatItemTools.mts').ItemToolDeps>,
 *   templateFill?: Partial<Parameters<typeof import('./chatTemplateFillTools.mts').makeProjectTemplateFillTools>[0]> }} [deps]
 */
function makeProjectChatTools(deps = {}) {
    const getProjectRole = deps.getProjectRole || ((userId, projectId) => require('../auth/projectAccess').getProjectRole(userId, projectId));
    const getUser = deps.getUser || ((id) => require('../stores/userStore').getUser(id));
    const projectOrg = () => deps.projectOrg || require('./projectOrg');
    const documents = () => deps.documents || require('../stores/documentStore');
    const notebooks = () => deps.notebooks || require('../stores/notebookStore');
    const membership = () => deps.membership || require('./membership');
    const recordCreated = deps.recordCreated || ((e) => require('../core/projectContent/changeFeed').recordItemCreated(e));
    const markdownToHtml = deps.markdownToHtml || ((md) => require('../core/markdown').markdownToHtml(md));
    // The web search is integrations/' (a feature), looked up through core's feature-module registry.
    const searchDefinition = deps.searchDefinition || (() => featureModule('integrations/agentSearchTools').AGENT_SEARCH_TOOLS[0]);
    const runSearch = deps.runSearch || ((name, args) => featureModule('integrations/agentSearchTools').executeWebSearch(name, args));
    // A search is offered only where the administrator set one up: the service, the Serper key, or a provider.
    const searchAvailable = deps.searchAvailable || (async () => {
        const configStore = require('../stores/configStore');
        const provider = await configStore.getConfig('search_provider');
        if (provider === 'bing' || provider === 'node-search') return true;
        if (process.env.SEARCH_SERVICE_URL || await configStore.getConfig('agent_search_url')) return true;
        return !!(await configStore.getSecret('serper_api_key'));
    });
    const notebooksAllowed = deps.notebooksAllowed || (async ({ userId, orgId, session }) => {
        const enabled = (await require('../stores/configStore').getConfig('feature_notebooks_enabled')) !== false;
        if (!enabled) return false;
        const { hasCapability } = require('../core/entitlements/entitlements');
        if (!(await hasCapability('notebooks', { userId, orgId: orgId || null, session: session || null }))) return false;
        return require('../auth/permissions').hasPermission(userId, 'use_notebooks', session || null);
    });
    // The tools on what the project already holds run behind the same gates.
    const itemTools = makeProjectItemTools({ getProjectRole, membership, notebooksAllowed, projectOrg, markdownToHtml, ...(deps.items || {}) });
    // Filling in a template together: the document is the project's (projects/chatTemplateFillTools.mts).
    const fillTools = makeProjectTemplateFillTools({ getProjectRole, membership, projectOrg, ...(deps.templateFill || {}) });

    /** @param {{ kind?: string | null }} project */
    const meetingsHeld = (project) => membership().isAllowedIn('meeting', project.kind ?? null);

    /**
     * The tools on what the project already holds. Whatever can be made can first be looked for, and the
     * meeting notes filed here can be read to answer from; only a notebook can be changed. A project holds
     * tasks unless it is a Studio Solution: what is open can be read to answer from.
     * @param {{ kind?: string | null }} project
     * @param {boolean} canMake
     * @param {boolean} notebooksHere
     */
    function itemDefinitions(project, canMake, notebooksHere) {
        const out = [];
        if (canMake || meetingsHeld(project)) out.push(ITEM_DEFINITIONS.list_project_items, ITEM_DEFINITIONS.read_project_item);
        if (notebooksHere) out.push(ITEM_DEFINITIONS.edit_notebook);
        if (project.kind !== 'solution') out.push(ITEM_DEFINITIONS.list_project_tasks);
        return out;
    }

    /** The tool definitions this asker may be offered right now. */
    async function offered({ project, userId, orgId, session }) {
        const out = [];
        try {
            const role = await getProjectRole(userId, project.id);
            if (role !== 'owner' && role !== 'editor') return [];
            if (membership().isAllowedIn('document', project.kind ?? null)) out.push(DEFINITIONS.create_document);
            const notebooksHere = membership().isAllowedIn('notebook', project.kind ?? null) && await notebooksAllowed({ userId, orgId, session });
            if (notebooksHere) out.push(DEFINITIONS.create_notebook);
            out.push(...itemDefinitions(project, out.length > 0, notebooksHere));
            out.push(...await fillTools.offered(project, userId));
            if (await searchAvailable()) out.push(searchDefinition());
        } catch (err) {
            log.warn(`[ProjectChatTools] tools not offered for ${project && project.id}: ${err && /** @type {Error} */ (err).message}`);
            return [];
        }
        return out;
    }

    /**
     * One run of tools for one answer: `execute(name, args)` for the loop, and
     * `created` and `edited` (`{ kind, id, name }` in order) for the message
     * that follows. An edit has its own budget: it never uses up the one for
     * making things. `chatId`: the team chat answered in (a template filled in there is that chat's).
     * @param {{ project: any, userId: string, orgId?: string|null, session?: any, chatId?: string|null }} a
     */
    function forAnswer({ project, userId, orgId, session: authSession, chatId = null }) {
        /** @type {{ kind: 'document'|'notebook'|'template', id: string, name: string }[]} */
        const created = [];
        const items = itemTools.forAnswer({ project, userId, orgId, session: authSession });
        const fills = fillTools.forAnswer({ project, userId, chatId });
        let searches = 0;
        /**
         * @param {string} error
         */
        const refuse = (error) => JSON.stringify({ ok: false, error });

        /**
         * @param {string} kind
         * @param {string} noun
         */
        async function checked(kind, noun) {
            if (created.length >= MAX_ITEMS_PER_ANSWER) return { error: `At most ${MAX_ITEMS_PER_ANSWER} items can be made in one answer.` };
            const role = await getProjectRole(userId, project.id);
            if (role !== 'owner' && role !== 'editor') return { error: 'The person who asked can no longer add to this project.' };
            if (!membership().isAllowedIn(kind, project.kind ?? null)) return { error: `This project holds no ${noun}.` };
            const user = await getUser(userId);
            const { projectOrgOf, belongsToProjectOrg } = projectOrg();
            if (!await belongsToProjectOrg(userId, await projectOrgOf(project))) return { error: 'This project belongs to another organization.' };
            return { user };
        }

        async function createDocument(args) {
            const name = str(args.name, NAME_MAX);
            if (!name) return refuse('A document needs a name.');
            const designed = args.format === 'designed';
            const template = designed && args.template === true;
            const gate = await checked('document', 'documents');
            if (gate.error) return refuse(gate.error);
            if (designed) return createDesigned({ name, args, template });
            const content = str(args.content, CONTENT_MAX);
            const doc = await documents().createDocument({
                userId, name, docType: 'page', bodyHtml: content ? markdownToHtml(content) : '',
                kind: 'document', visibility: 'private', projectId: project.id, projectOrgChecked: true,
            });
            await recordCreated({ projectId: project.id, itemType: 'document', itemId: doc.id, actorId: userId });
            created.push({ kind: 'document', id: doc.id, name: doc.name || name });
            return JSON.stringify({ ok: true, kind: 'document', id: doc.id, name: doc.name || name, url: `/app/projects/${project.id}/documents/${doc.id}` });
        }

        /**
         * A document with its own HTML and CSS. Filed in the project like any document; a template is the exception
         * (the library holds templates apart from a project's documents), so it is made in the asker's own library.
         */
        async function createDesigned({ name, args, template }) {
            const bodyHtml = typeof args.bodyHtml === 'string' ? args.bodyHtml.trim().slice(0, HTML_MAX) : '';
            if (!bodyHtml) return refuse('A designed document needs its bodyHtml.');
            const css = typeof args.css === 'string' ? args.css.slice(0, CSS_MAX) : '';
            const docType = DESIGNED_TYPES.includes(args.docType) ? args.docType : 'document';
            const doc = await documents().createDocument({
                userId, name, docType, bodyHtml, css,
                settings: args.useHouseStyle === false ? { houseStyle: false } : {},
                kind: template ? 'template' : 'document', visibility: 'private',
                ...(template ? {} : { projectId: project.id, projectOrgChecked: true }),
            });
            if (template) {
                created.push({ kind: 'template', id: doc.id, name: doc.name || name });
                return JSON.stringify({
                    ok: true, kind: 'template', id: doc.id, name: doc.name || name, url: `/app/studio/documents/${doc.id}`, inProject: false,
                    note: 'Saved as a template in the asker\'s own document library, not in the project.',
                });
            }
            await recordCreated({ projectId: project.id, itemType: 'document', itemId: doc.id, actorId: userId });
            created.push({ kind: 'document', id: doc.id, name: doc.name || name });
            return JSON.stringify({ ok: true, kind: 'document', id: doc.id, name: doc.name || name, url: `/app/projects/${project.id}/documents/${doc.id}` });
        }

        async function createNotebook(args) {
            const name = str(args.name, NAME_MAX);
            const content = str(args.content, CONTENT_MAX);
            if (!name) return refuse('A notebook needs a name.');
            if (!(await notebooksAllowed({ userId, orgId, session: authSession }))) return refuse('Notebooks are not available to the person who asked.');
            const gate = await checked('notebook', 'notebooks');
            if (gate.error) return refuse(gate.error);
            const nb = await notebooks().createNotebook({
                userId, name, description: str(args.description, DESCRIPTION_MAX), projectId: project.id,
                organizationId: projectOrg().itemOrgFor(project, gate.user),
            });
            if (content) await notebooks().updateNotebook(nb.id, userId, { documentContent: content });
            await recordCreated({ projectId: project.id, itemType: 'notebook', itemId: nb.id, actorId: userId });
            created.push({ kind: 'notebook', id: nb.id, name: nb.name || name });
            return JSON.stringify({ ok: true, kind: 'notebook', id: nb.id, name: nb.name || name, url: `/app/projects/${project.id}/notebooks/${nb.id}` });
        }

        /** A web search: read-only, so it makes nothing and counts against its own small budget. */
        async function search(args) {
            const query = str(args.query, QUERY_MAX);
            if (!query) return refuse('A search needs a query.');
            if (searches >= MAX_SEARCHES) return refuse(`At most ${MAX_SEARCHES} searches can be made in one answer.`);
            const role = await getProjectRole(userId, project.id);
            if (role !== 'owner' && role !== 'editor') return refuse('The person who asked can no longer use this project.');
            searches += 1;
            const out = await runSearch(SEARCH_TOOL, { ...args, query });
            const text = typeof out === 'string' ? out : JSON.stringify(out);
            return text.length > SEARCH_RESULT_MAX ? `${text.slice(0, SEARCH_RESULT_MAX)}\n…` : text;
        }

        /** @param {string} name @param {unknown} args */
        async function execute(name, args) {
            // The allow-list is enforced here, not only by what was offered: a model can name any tool.
            if (!TOOL_NAMES.includes(name)) return refuse('That tool is not available in a team chat.');
            const input = args && typeof args === 'object' ? args : {};
            if (ITEM_TOOL_NAMES.includes(name)) return items.execute(name, input);
            if (PROJECT_TEMPLATE_FILL_TOOL_NAMES.includes(name)) return fills.execute(name, /** @type {Record<string, unknown>} */ (input));
            if (name === SEARCH_TOOL) {
                try {
                    return await search(input);
                } catch (err) {
                    log.warn(`[ProjectChatTools] search failed in project ${project.id}: ${err && /** @type {Error} */ (err).message}`);
                    return refuse('The search could not be run.');
                }
            }
            try {
                return name === 'create_document' ? await createDocument(input) : await createNotebook(input);
            } catch (err) {
                log.warn(`[ProjectChatTools] ${name} failed in project ${project.id}: ${err && (err.errorClass || err.code || /** @type {Error} */ (err).message)}`);
                // A refusal the store states on purpose is a sentence; anything else stays generic.
                const status = Number(err && err.status);
                return refuse(status >= 400 && status < 500 && /** @type {Error} */ (err).message ? String(/** @type {Error} */ (err).message).slice(0, 200) : 'It could not be made.');
            }
        }

        // What was filled in counts as changed: the answer gets its chip and its form.
        return { execute, created, get edited() { return [...items.edited, ...fills.touched]; } };
    }

    return { offered, forAnswer };
}

module.exports = { makeProjectChatTools, TOOL_NAMES, SEARCH_TOOL, MAX_ITEMS_PER_ANSWER, MAX_SEARCHES, MAX_ROUNDS };

/**
 * The arguments of a tool call, as the definitions above describe them (what the model sent; every use checks the type).
 * @typedef {{ name?: string, description?: string, content?: string, format?: string, docType?: string, bodyHtml?: string,
 *             css?: string, template?: boolean, useHouseStyle?: boolean, query?: string }} ToolArgs
 */
