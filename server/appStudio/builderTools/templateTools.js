// @typecheck
/**
 * App Studio builder tools — templates: the gallery (app_list_templates),
 * installing one as the app foundation (app_apply_template) and capturing
 * this app as a reusable template (app_save_as_template).
 */

'use strict';

const { canonicalizeAppDefinition } = require('../canonicalize');
const { schemaNewerMessage } = require('../schemaSince.mts');
const { definitionFromTemplate } = require('../templateDefinition.mts');
const { capStr } = require('./shared');
const { persistDraft } = require('./persistence');
const { rowCountsById } = require('./dataTools');
const log = require('../../telemetry/log');
const { fallback } = require('../../utils/bestEffort');

/** True when the draft is untouched — one empty screen, no actions, no tables. */
function isFreshDraft(draftWrap) {
    const def = draftWrap?.def || {};
    const screens = Array.isArray(def.screens) ? def.screens : [];
    if (screens.length !== 1) return false;
    const sole = screens[0];
    const sections = Array.isArray(sole.sections) ? sole.sections : [];
    if (sections.some((s) => Array.isArray(s.children) && s.children.length > 0)) return false;
    if (def.actions && Object.keys(def.actions).length > 0) return false;
    const model = draftWrap?.dataModel;
    if (model && Array.isArray(model.tables) && model.tables.length > 0) return false;
    return true;
}

/** Lazy-load the templates gallery module; null when unavailable. */
function loadTemplatesModule() {
    try { return require('../templates'); } catch (_) { return null; }
}

/** Lazy-load the merged (built-in + captured) registry; null when unavailable. */
function loadTemplateRegistry() {
    try { return require('../templateRegistry'); } catch (_) { return null; }
}

/**
 * The visibility scope for captured templates — see templateRegistry.js. The person who asks: on a
 * builder's turn that is the builder (`actorId`), never the owner whose app it is (`userId`), so a
 * builder sees the templates a builder sees and not the owner's private ones.
 */
function viewerScope(draftWrap) {
    return {
        userId: draftWrap?.actorId || draftWrap?.userId,
        orgIds: draftWrap?.orgId ? [draftWrap.orgId] : [],
    };
}

/**
 * Cut at a word boundary with an ellipsis; text that already fits is untouched.
 * @param {number} max
 */
function shortenAtWord(text, max) {
    if (typeof text !== 'string') return '';
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > max * 0.5 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.\-]+$/, '')}…`;
}

/** One gallery row; counts come from the row itself (captured) or the full built-in constant. */
function compactTemplateRow(t, byId) {
    const src = byId.get(t.id) || t;
    return {
        id: t.id,
        name: t.title || t.name || t.id,
        description: shortenAtWord(t.description, 240),
        screens: Number.isInteger(t.screenCount) ? t.screenCount : (Array.isArray(src.definition?.screens) ? src.definition.screens.length : 0),
        tables: Number.isInteger(t.tableCount) ? t.tableCount : (Array.isArray(src.dataModel?.tables) ? src.dataModel.tables.length : 0),
        ...(t.source === 'captured' ? { source: 'captured', version: t.version } : {}),
    };
}

/**
 * app_list_templates — compact gallery rows for the model to choose from.
 * Lists BOTH the built-in starters and the templates this user's organisation
 * captured from its own apps (app_save_as_template), because from the model's
 * point of view they are the same thing: an id you can apply.
 */
async function applyListTemplates(draftWrap) {
    const registry = loadTemplateRegistry();
    const templates = loadTemplatesModule();
    if (!registry && !templates) {
        return { error: 'Templates are not available.', _fixHint: 'Build the app directly with app_upsert_table / app_add_components instead.' };
    }
    let rows;
    try {
        rows = registry
            ? await registry.listAvailableTemplates(viewerScope(draftWrap))
            : templates.listTemplates();
    } catch (e) {
        return { error: `Could not list templates: ${/** @type {Error} */ (e).message}` };
    }
    // Built-in rows carry no definition (listTemplates strips the heavy fields),
    // so the screen/table counts come from the full constant. A captured row
    // reports its own counts (screenCount / tableCount, computed in SQL).
    const full = Array.isArray(templates?.TEMPLATES) ? templates.TEMPLATES : [];
    const byId = new Map(full.map((t) => [t.id, t]));
    const compact = (Array.isArray(rows) ? rows : []).slice(0, 60).map((t) => compactTemplateRow(t, byId));
    return {
        templates: compact,
        note: compact.length
            ? 'Apply one with app_apply_template { templateId } on a fresh draft, then customise. Rows marked source:"captured" were made from an app in this organisation with app_save_as_template.'
            : 'No templates available — build directly.',
    };
}

/**
 * Template provenance: the same stamp the REST create path writes, so a
 * pristine app installed over MCP is offered the newer version later
 * (templateUpgrade.js). Best-effort: a missing stamp costs the upgrade offer,
 * never the install.
 * @param {{ appId?: string|null, userId: string }} draftWrap
 * @param {{ id?: string, version?: number }} template
 * @param {unknown} definition the definition as stored, which the hash measures
 */
async function stampTemplateProvenance(draftWrap, template, definition) {
    try {
        const { hashDefinition } = require('../../core/packaging/definitionHash.mts');
        const { templateVersion } = require('../templates');
        const studioAppStore = require('../../stores/studioAppStore');
        if (typeof studioAppStore.setTemplateProvenance === 'function') {
            await studioAppStore.setTemplateProvenance(draftWrap.appId, draftWrap.userId, {
                templateId: template.id,
                templateVersion: template.version || templateVersion(template),
                templateInstallHash: hashDefinition(definition),
            });
        }
    } catch (e) {
        log.warn(`[builderTools] template provenance not stamped for ${draftWrap.appId}: ${e instanceof Error ? e.message : e}`);
    }
}

/**
 * app_apply_template — install a starter template as the app foundation via
 * templateInstall.installTemplate (the SINGLE template instantiation path;
 * deep-clones the definition, creates tables, seeds rows and datasets). Refused
 * unless the draft is untouched. On success the draft's def/dataModel/datasets
 * are reloaded so the route can emit fresh draft + data_model SSE.
 */
async function applyApplyTemplate(draftWrap, args) {
    const templateId = capStr(args?.templateId, 120);
    if (!templateId) return { error: 'templateId is required — call app_list_templates for the ids.' };
    if (!isFreshDraft(draftWrap)) {
        return {
            error: 'app_apply_template only works on a fresh, untouched draft (one empty screen, nothing built yet).',
            _fixHint: 'You have already started building. Continue with app_add_components / app_upsert_table, or start a new app to apply a template.',
        };
    }
    // Resolves BOTH kinds: a built-in id from the code gallery, or a `utpl_…`
    // one this organisation captured from its own app. Same install path.
    const registry = loadTemplateRegistry();
    const templates = loadTemplatesModule();
    /** @type {{ id?: string, version?: any, definition?: any } | null} */
    let template = null;
    try {
        template = registry
            ? await registry.resolveTemplate(templateId, viewerScope(draftWrap))
            : (templates && typeof templates.getTemplate === 'function' ? templates.getTemplate(templateId) : null);
    } catch (e) {
        return { error: `Could not read template ${JSON.stringify(templateId)}: ${/** @type {Error} */ (e).message}` };
    }
    if (!template) {
        return { error: `Unknown templateId ${JSON.stringify(templateId)}.`, _fixHint: 'Call app_list_templates for the available ids.' };
    }

    // installTemplate needs a persisted app row to write tables/rows into.
    if (!draftWrap.appId) {
        const created = await persistDraft(draftWrap);
        if (created.error) return created;
    }

    // SIBLING 5c owns server/appStudio/templateInstall.js — lazy-require so this
    // tool loads (and the schema stays live) even before that module lands.
    let templateInstall;
    try {
        templateInstall = require('../templateInstall');
    } catch (_) {
        return {
            error: 'Template installation is not available yet in this build.',
            _fixHint: 'Build the app directly (app_upsert_table + app_add_components) instead of applying a template.',
        };
    }
    if (!templateInstall || typeof templateInstall.installTemplate !== 'function') {
        return { error: 'Template installation is not available yet in this build.' };
    }

    /*
     * THE DEFINITION MUST COME ALONG WITH THE DATA.
     *
     * Installing only the DATA side and then re-reading the app's
     * definition from the store would find, on the fresh draft this tool insists
     * on, still one empty screen. Applying a 7-screen template over MCP would
     * produce an app with all its tables, all its rows, its roles and its
     * connector, and nothing to look at. The docstring above says "deep-clones
     * the definition"; the REST create-from-template path does exactly that,
     * which is why the product UI never shows the hole.
     * The same recipe as the REST create (appStudio/templateDefinition.mts): deep-clone
     * (the built-in TEMPLATES constant is shared and must never be mutated), keep the
     * name the app already has, canonicalize, and keep the zone the draft was given
     * when it was made if the template names none.
     */
    const fromTemplate = definitionFromTemplate(template.definition, {
        name: draftWrap.def?.meta?.name, zone: draftWrap.def?.format?.timeZone,
    });
    if (fromTemplate.refused) return { error: `Template "${templateId}" cannot be applied: ${schemaNewerMessage(fromTemplate.copy)}` };
    const zoned = fromTemplate.def;
    // The template's uploaded files go into this app; the draft refers to their ids here.
    const { carryTemplateAssets } = require('../portableAssetStore.mts');
    const carried = await carryTemplateAssets({
        app: { id: draftWrap.appId, userId: draftWrap.userId }, definition: zoned,
        seed: /** @type {{ seed?: unknown }} */ (template).seed, assets: /** @type {{ assets?: unknown }} */ (template).assets,
    });
    draftWrap.def = carried.definition;

    // Persist before the data install: templateInstall's seed rows go through
    // writeRecord against the STORED app, and a definition still sitting in
    // memory here would be lost if anything below threw.
    const savedDef = await persistDraft(draftWrap);
    if (savedDef.error) return savedDef;

    await stampTemplateProvenance(draftWrap, template, draftWrap.def);

    let out;
    try {
        out = await templateInstall.installTemplate({ appId: draftWrap.appId, ownerId: draftWrap.userId, template, assetIds: carried.ids });
    } catch (e) {
        return { error: `Could not install template "${templateId}": ${/** @type {Error} */ (e).message}` };
    }
    if (!out || out.ok === false) {
        return { error: (out && out.error) || `Template "${templateId}" could not be installed.` };
    }
    // The install pointed the screens' dataset bindings at this app's datasets: the stamp follows.
    if (out.definition) await stampTemplateProvenance(draftWrap, template, out.definition);

    // Reload the draft's two sides so the route emits the real post-install state.
    try {
        const reloadStore = require('../../stores/studioAppStore');
        const app = await reloadStore.getStudioApp(draftWrap.appId);
        if (app && app.definition && Object.keys(app.definition).length) {
            const { def, refused } = canonicalizeAppDefinition(app.definition);
            if (!refused) {
                draftWrap.def = def;
                draftWrap.version = app.definitionVersion;
            }
        }
    } catch (err) { fallback('appStudio/builderTools/templateTools:applyApplyTemplate', err); /* keep the current def — the route re-persists on the next mutation */ }
    try {
        const studioAppDataStore = require('../../stores/studioAppDataStore');
        const dataMeta = await studioAppDataStore.getDataModel(draftWrap.appId, draftWrap.userId);
        draftWrap.dataModel = dataMeta?.model ?? draftWrap.dataModel ?? null;
        draftWrap.dataModelVersion = dataMeta?.modelVersion ?? draftWrap.dataModelVersion ?? 0;
        draftWrap.rowCounts = rowCountsById(draftWrap.dataModel, dataMeta?.rowCounts);
        const datasetRows = await studioAppDataStore.listDatasets(draftWrap.appId, draftWrap.userId);
        draftWrap.datasetIds = (datasetRows || []).map((d) => ({ id: d.id, name: d.name }));
    } catch (err) { fallback('appStudio/builderTools/templateTools:applyApplyTemplate#2', err); /* data side is advisory for the emit; tools re-read it next turn */ }

    return {
        ok: true,
        appId: draftWrap.appId,
        templateId,
        screens: Array.isArray(draftWrap.def?.screens) ? draftWrap.def.screens.length : 0,
        actions: draftWrap.def?.actions ? Object.keys(draftWrap.def.actions).length : 0,
        ...(out.dataModelVersion !== undefined ? { dataModelVersion: out.dataModelVersion } : {}),
        ...(carried.report ? { assets: carried.report } : {}),
        _hints: ['Template installed. Customise it with the normal tools — the new tables, rows and screens are in the draft state.'],
    };
}

/**
 * app_save_as_template — capture THIS app as a reusable template.
 *
 * The inverse of app_apply_template, and deliberately its mirror: what comes
 * out installs through the same templateInstall path a built-in starter does.
 * See templateCapture.js for what is scrubbed (automation ids, file values,
 * system columns, relations to rows that did not travel) and why.
 *
 * It reads the app and writes a row in a DIFFERENT table, so it is NOT in
 * MUTATING_TOOLS: there is no draft change to persist, and adding one would
 * make the CAS version move for a call that changed nothing about the app.
 */
async function applySaveAsTemplate(draftWrap, args) {
    if (!draftWrap.appId) {
        return {
            error: 'Save this app first — there is nothing persisted to capture yet.',
            _fixHint: 'Any mutating tool (app_set_meta is enough) creates the app row.',
        };
    }
    const title = capStr(args?.title, 80);
    if (!title) return { error: 'title is required — it names the template in the gallery.' };

    const seedTables = Array.isArray(args?.seedTables)
        ? args.seedTables.filter((t) => typeof t === 'string' && t)
        : [];

    /** @type {{ ok?: boolean, errors?: string[], _fixHint?: string, template?: any, report?: any }} */
    let capture;
    try {
        const { captureFromApp } = require('../templateCaptureFromApp.mts');
        capture = await captureFromApp({
            appId: draftWrap.appId,
            userId: draftWrap.userId,
            definition: draftWrap.def,
            dataModel: draftWrap.dataModel || null,
            seedTables,
            withTests: args?.withTests === true,
            meta: {
                title,
                description: capStr(args?.description, 400),
                category: capStr(args?.category, 40),
                icon: capStr(args?.icon, 40),
                tags: Array.isArray(args?.tags) ? args.tags : [],
            },
        });
    } catch (e) {
        return { error: `Could not capture the app: ${/** @type {Error} */ (e).message}` };
    }

    if (!capture.ok) {
        return {
            error: `The app cannot be captured as a template yet: ${capture.errors.join('; ')}`,
            ...(capture._fixHint ? { _fixHint: capture._fixHint } : {
                _fixHint: 'Run app_dry_run and fix the validation errors first — a template has to install clean.',
            }),
        };
    }

    const { template, report } = capture;
    let saved;
    try {
        const store = require('../../stores/studioAppTemplateStore');
        saved = await store.saveTemplate({
            id: capStr(args?.templateId, 60) || null,
            organizationId: draftWrap.orgId || null,
            createdBy: draftWrap.userId,
            sourceAppId: draftWrap.appId,
            title: template.title,
            description: template.description,
            category: template.category,
            icon: template.icon,
            tags: template.tags,
            payload: {
                definition: template.definition,
                ...(template.dataModel ? { dataModel: template.dataModel } : {}),
                ...(template.seed ? { seed: template.seed } : {}),
                ...(template.datasets ? { datasets: template.datasets } : {}),
                ...(template.assets ? { assets: template.assets } : {}),
                // The app parts (the tests), from the register: appParts.mts.
                ...require('../appParts.mts').pickParts(template),
            },
        });
    } catch (e) {
        return { error: `Could not save the template: ${/** @type {Error} */ (e).message}` };
    }

    const hints = [
        `Saved as template ${saved.id} (v${saved.version}). Install it with app_apply_template { templateId: "${saved.id}" } on a fresh app.`,
    ];
    if (!report.seededRows) {
        hints.push('No rows were captured. Pass seedTables with the ids of tables holding VOCABULARY (option lists, column maps) — never tables holding customer records.');
    }
    for (const req of report.requires) {
        if (req.kind === 'connector') hints.push(`Whoever installs this must create connector(s): ${req.ids.join(', ')}.`);
        if (req.kind === 'automation') hints.push(`${req.count} run_automation step(s) were cleared — the installer wires their own automation.`);
        if (req.kind === 'knowledge_base') hints.push(`References ${req.ids.length} knowledge base(s) that will not exist after install.`);
    }

    return {
        ok: true,
        templateId: saved.id,
        version: saved.version,
        title: saved.title,
        scope: draftWrap.orgId ? 'organisation' : 'private',
        ...report,
        _hints: hints,
    };
}

module.exports = {
    applyListTemplates,
    applyApplyTemplate,
    applySaveAsTemplate,
    // internal, re-exported through ../builderTools.js _test
    isFreshDraft,
    shortenAtWord,
    compactTemplateRow,
};
