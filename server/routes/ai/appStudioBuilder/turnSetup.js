// @typecheck strict
/**
 * App Studio Builder — everything a turn needs BEFORE the stream opens.
 *
 * Reading the request contract, loading the owner's draft, loading the app's
 * data model, and re-attaching the state that survives between turns (the
 * agent's checklist, the brief, the screen constraint). All of it runs
 * pre-SSE on purpose: a rejection here is still clean JSON with a status the
 * client can branch on, not an `error` event inside a 200 stream.
 *
 * The request contract is a zod schema, PARSED here rather than mounted,
 * because the route answers whatever readTurnRequest returns verbatim (see
 * chatStream.js); a refusal carries the same `{ error, code:
 * 'invalid_request', details }` validate() would. Two values were read with a
 * silent default behind them:
 *
 *   - a `planMode` outside auto/always/never became 'auto', so a misspelled
 *     'never' could still stop the build for a plan;
 *   - a `plan` whose action was not exactly 'approve' was no approval: with a
 *     message the turn ran as an ordinary one, and the plan the person had
 *     just edited and approved was silently dropped.
 *
 * Three stay open, each behind its own gate: `context` is whitelisted by
 * sanitizeEditorContext, `images` by sanitizeInboundImages (its sentences and
 * its `invalid_image` code are what the composer shows), and `plan.plan` by
 * boundPlanArtifact.
 *
 * NOT closed here: an unknown `modelTier`. Which tiers this person may use is
 * configuration that modelSelection.js reads, so this synchronous contract
 * cannot know: modelSelection refuses a tier outside that list (403
 * tier_not_permitted). One that is theirs runs on its own model, custom
 * tiers included; with no model configured a built-in tier falls back to the
 * global default model and a custom tier is refused (model_unavailable).
 */

const { z, typeError } = require('../../../utils/zod');
const studioAppStore = require('../../../stores/studioAppStore');
const studioAppDataStore = require('../../../stores/studioAppDataStore');
const { datasetEntry } = require('../../../appStudio/datasetParams.mts');
const { canonicalizeAppDefinition } = require('../../../appStudio/canonicalize');
const { schemaNewerError } = require('../../../appStudio/schemaSince.mts');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
const { briefForNaming } = require('../../../appStudio/builderTools/appNaming');
const { startFromCard } = require('../../../appStudio/builderTools/cardMeta.mts');
const { describeLinkedTables, overlayLinkedRowCounts } = require('../../../appStudio/linkedTables');
const { normalizePlanTodos } = require('../../../core/llm/planChecklist');
const { deriveScreenConstraints } = require('../../../core/llm/screenConstraints');
const { sanitizeInboundImages } = require('../../../usecases/ai/appStudioBuilder/inboundImages');
const { sanitizeEditorContext } = require('../../../usecases/ai/appStudioBuilder/turnNotes');
const { normalizeRowCounts } = require('../../../usecases/ai/appStudioBuilder/dataModelEvent');
const { fallback } = require('../../../utils/bestEffort');

const PLAN_MODES = ['auto', 'always', 'never'];
const { WORK_MODES } = require('../../../usecases/ai/appStudioBuilder/workMode.mts');

const TurnBody = z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object({
    // Optional: approval, continuation and image-only turns may carry none.
    message: z.string({ error: typeError({ invalid: 'message is the text of your turn.' }) }).nullish(),
    appId: z.string({ error: typeError({ invalid: 'appId is the id of the app being built.' }) }).nullish(),
    builderSessionId: z.string({ error: typeError({ invalid: 'builderSessionId must be text.' }) }).nullish(),
    modelTier: z.string({ error: typeError({ invalid: 'modelTier is the name of a model tier.' }) }).optional(),
    // Accepted for parity with the other builders; apps carry no time semantics yet.
    timezone: z.string({ error: typeError({ invalid: 'timezone is a zone name, like Europe/Amsterdam.' }) }).optional(),
    context: z.record(z.string(), z.unknown(), { error: typeError({ invalid: "context is the editor's focus, an object." }) }).nullish(),
    planMode: z.enum(PLAN_MODES, { error: () => "planMode is 'auto', 'always' or 'never'." }).optional(),
    // The assistant work mode (workMode.mts). Absent = the builder as it always was: no question tool, no mode note.
    workMode: z.enum(WORK_MODES, { error: () => "workMode is 'describe', 'discuss', 'plan' or 'build'." }).optional(),
    // An APPROVAL turn: inject + persist the approved plan, checkpoint, build.
    plan: z.object({
        planId: z.string({ error: typeError({ invalid: 'plan.planId must be text.' }) }).optional(),
        action: z.enum(['approve'], { error: () => "plan.action is 'approve' — the one thing a turn does with a plan." }),
        plan: z.unknown().optional(),
    }, { error: typeError({ invalid: "plan is { planId, action: 'approve', plan }." }) }).strict().nullish(),
    // Resumes a budget-exhausted plan on the SAME tier (skips the classifier).
    continueToken: z.string({ error: typeError({ invalid: 'continueToken is the token the previous turn handed back.' }) }).nullish(),
    images: z.unknown().optional(),
}).strict());

/**
 * The turn's request contract: `req.body` → the inputs the rest of the turn
 * reads, or `{ failed: { status, body } }` for the route to answer verbatim.
 * @param {import('express').Request} req
 */
function readTurnRequest(req) {
    const parsed = TurnBody.safeParse(req.body);
    if (!parsed.success) {
        const details = parsed.error.issues.map((i) => ({ path: ['body', ...i.path].join('.'), message: i.message }));
        return { failed: { status: 400, body: { error: details[0].message, code: 'invalid_request', details } } };
    }
    const body = parsed.data;
    const {
        message,
        appId: requestedAppId,
        builderSessionId: clientSession,
        modelTier = 'auto',
    } = body;
    // Editor context (what the user is looking at) — whitelisted + bounded,
    // rendered as a machine message after the draft state (never persisted).
    const editorContext = sanitizeEditorContext(body.context);

    // ── Wave 5 plan-first UX request contract ──
    //   planMode: 'auto' (default) | 'always' | 'never'
    //   plan: { planId, action:'approve', plan:<possibly-edited artifact> }
    //   continueToken: resumes a budget-exhausted plan on the SAME tier.
    const planMode = body.planMode || 'auto';
    const planApproval = body.plan || undefined;
    const isApproval = !!planApproval;
    const continueToken = body.continueToken || null;

    // ── Inbound user images (screenshots the human is showing the builder).
    //    UNTRUSTED input: validated here, pre-SSE, so a rejection stays clean
    //    JSON; attached ONLY to the role:'user' turn message further down —
    //    never to the (prompt-cached) system prompt. The client's own checks
    //    are a courtesy; THIS is the control. ──
    const imageCheck = sanitizeInboundImages(body.images);
    if (imageCheck.error) {
        return { failed: { status: 400, body: { error: imageCheck.error, code: 'invalid_image' } } };
    }
    const inboundImages = imageCheck.images || []; // a check without an error carries its list

    // Approval/continuation turns carry an implicit instruction when the client
    // sends no prose. Everything else still requires a message — unless the
    // human attached a picture, which is itself the ask ("make it look like
    // this"), so an image-only turn is allowed.
    let effectiveMessage = message;
    if (!effectiveMessage || !effectiveMessage.trim()) {
        if (isApproval) effectiveMessage = 'Build the approved plan.';
        else if (continueToken) effectiveMessage = 'Continue with the next phase of the approved plan.';
        else if (inboundImages.length) effectiveMessage = 'Look at the image(s) I attached.';
        else return { failed: { status: 400, body: { error: 'Message required' } } };
    }
    return {
        message, requestedAppId, clientSession, modelTier, editorContext,
        planMode, planApproval, isApproval, continueToken, inboundImages, effectiveMessage,
        workMode: body.workMode,
    };
}

/**
 * How the caller builds the app this turn edits: 'owner', 'builder' (a builder of the app who may
 * build apps at all: manage_apps and the App Studio grant, as on the builder's hand routes), or null.
 * @param {{ id: string, userId: string, organizationId?: string|null }} app
 * @param {string} userId
 * @returns {Promise<'owner'|'builder'|null>}
 */
async function turnRoleOf(app, userId) {
    if (studioAppStore.canWriteStudioApp(app, userId)) return 'owner';
    const access = require('../../studioApps/access');
    if (await access.buildRoleOf(app, userId) !== 'builder') return null;
    return await access.canBuildApps(userId) ? 'builder' : null;
}

/**
 * The draft this turn edits, plus the persisted builder session it continues. The owner's turn
 * works as it always did. A builder of the app gets a turn within a builder's rights: the stores
 * read the owner's app (`userId` is the owner, as on the builder's hand routes), the writes save
 * part by part as the builder (`partSaves`, ./builderSaves.mts), and the tools a builder may not
 * use answer the owner-only sentence (appStudio/builderTools/builderTurnRights.mts). The builder's
 * conversation is their own (studio_app_builder_sessions), never the owner's.
 * `{ notFound: true }` is the route's pre-SSE 404 (anyone else); a store failure throws and the
 * route answers 500, as it always did.
 * @param {import('express').Request} req
 * @param {{ userId: string, requestedAppId?: string|null, clientSession?: string|null }} opts
 */
async function loadDraftWrap(req, { userId, requestedAppId, clientSession }) {
    let draftWrap;
    let priorSnapshot = null;
    if (requestedAppId) {
        const app = await studioAppStore.getStudioApp(requestedAppId);
        const role = app ? await turnRoleOf(app, userId) : null;
        if (!app || !role) {
            return { notFound: true };
        }
        // An app a Solution stage manages is changed in Dev and deployed: refuse
        // before any billed turn runs (pre-SSE, so a clean 409 managed_part).
        if (app.projectId) {
            const managedParts = require('../../../stores/managedPartsDefault');
            const info = await managedParts.managedInfo(app.projectId);
            if (info) throw managedParts.managedPartError(info);
        }
        const { def, refused } = canonicalizeAppDefinition(
            app.definition && Object.keys(app.definition).length ? app.definition : emptyDefinition(app.name),
        );
        // Pre-SSE, like the managed refusal above: a clean 422 schema_newer.
        if (refused) throw schemaNewerError(app.definition);
        // The owner continues the app's conversation; a builder their own (one per app and builder).
        priorSnapshot = await (role === 'owner' ? studioAppStore.getBuilderSession(app.id, userId) : studioAppStore.getBuilderSessionOf(app.id, userId))
            .catch((e) => fallback('routes/ai/appStudioBuilder/turnSetup:loadDraftWrap', e, null));
        // The owner's turn starts from the name and description on the app's card (a rename writes only
        // the card), and remembers them: the card is written again only when this turn changes them.
        draftWrap = {
            userId: app.userId,
            orgId: app.organizationId || req.session?.user?.organizationId || null,
            appId: app.id,
            version: app.definitionVersion,
            builderSessionId: clientSession || priorSnapshot?.sessionId || `as_${Date.now().toString(36)}`,
            ...startFromCard(def, role === 'owner' ? app : null),
        };
        if (role === 'builder') {
            const { builderPartSaves } = require('../../../usecases/ai/appStudioBuilder/builderSaves.mts');
            Object.assign(draftWrap, { buildRole: 'builder', actorId: userId, partSaves: builderPartSaves(userId) });
        }
    } else {
        draftWrap = {
            userId,
            orgId: req.session?.user?.organizationId || null,
            appId: null,
            version: null,
            builderSessionId: clientSession || `as_${Date.now().toString(36)}`,
            def: emptyDefinition('Untitled app'),
        };
    }
    return { draftWrap, priorSnapshot };
}

/**
 * The app's data model + dataset ids, onto the draftWrap. Best-effort: the
 * caller swallows a store failure and the data-reference checks are skipped
 * for this turn (never a 500).
 * @param {import('../../../appStudio/builderTools').BuilderDraft} draftWrap
 * @param {string} userId
 */
async function loadTurnDataModel(draftWrap, userId) {
    if (draftWrap.appId) {
        const dataMeta = await studioAppDataStore.getDataModel(draftWrap.appId, userId);
        draftWrap.dataModel = dataMeta?.model ?? null;
        draftWrap.dataModelVersion = dataMeta?.modelVersion ?? 0;
        draftWrap.rowCounts = normalizeRowCounts(draftWrap.dataModel, dataMeta?.rowCounts);
        const datasetRows = await studioAppDataStore.listDatasets(draftWrap.appId, userId);
        draftWrap.datasetIds = (datasetRows || []).map(datasetEntry);
        // Tables whose rows live in a Studio datatable (a Nextcloud mirror,
        // an org table): what they are and how many LIVE rows they hold —
        // the per-app recount above says 0 for them. Lazy: an app with no
        // linked table never touches the datatable stores.
        // A builder's turn describes only the linked tables they hold a grade on too.
        draftWrap.linkedTables = await describeLinkedTables(draftWrap.dataModel, userId, {}, draftWrap.actorId ?? null);
        draftWrap.rowCounts = overlayLinkedRowCounts(/** @type {Record<string, number>} */ (draftWrap.rowCounts), draftWrap.linkedTables);
    } else {
        // Fresh app: no database yet — any table/dataset reference is a
        // real error the validation loop should catch.
        draftWrap.dataModel = null;
        draftWrap.dataModelVersion = 0;
        draftWrap.rowCounts = {};
        draftWrap.datasetIds = [];
        draftWrap.linkedTables = new Map();
    }
    // The owner's Studio tables — the same list the publish gate and
    // app_finalize use. With it a `source.datatableId` that points nowhere
    // is an ERROR the model is told about while it still has rounds left;
    // without it every binding on a linked table came back as the
    // unactionable warning `binding.datatable_unverified`.
    draftWrap._ownerDatatables = await require('../../../appStudio/datatableSource').listOwnerDatatableIds(userId);
}

/**
 * The state that survives between turns, re-attached to the draftWrap.
 * @param {import('../../../appStudio/builderTools').BuilderDraft & { _todos?: ReturnType<typeof normalizePlanTodos>, _screenConstraint?: ReturnType<typeof deriveScreenConstraints> }} draftWrap
 * @param {{ priorSnapshot?: { todos?: unknown, messages?: Array<{ role?: string, content?: unknown }>, brief?: string }|null, message?: string|null, planApproved?: boolean }} opts
 *   `planApproved`: a plan the person approved is in force this turn (approved now, or earlier and still building).
 */
function attachCrossTurnState(draftWrap, { priorSnapshot, message, planApproved = false }) {
// The agent's own checklist (app_set_plan) survives across turns on the
// snapshot, so a follow-up turn — or a refresh — shows the same list the
// model is ticking, and the progress inference has something to tick.
draftWrap._todos = Array.isArray(priorSnapshot?.todos) ? normalizePlanTodos(priorSnapshot.todos) : [];
draftWrap._turnMessage = briefForNaming(priorSnapshot?.messages, message, priorSnapshot?.brief); // the brief (first human message), for the finalize-time naming net
// What the person said about the app's SCREENS ("only a dashboard", "one
// screen", "no detail page"): THIS turn's words first — "add a detail
// page" on a later turn lifts the rule — else the brief's. The add-screen
// guard in definitionTools reads it; a rule in the prompt alone lost to
// the model's habit of adding a detail screen (playbooks, 2026-09-18).
// A plan the person approved already answers the brief: its screens are
// what they agreed to, so only this turn's own words still bind.
draftWrap._screenConstraint = deriveScreenConstraints(message) || (planApproved ? null : deriveScreenConstraints(draftWrap._turnMessage)) || null;
// The person's own words this turn: app_set_meta reads whether they ask for a new name (builderTools/cardMeta.mts).
draftWrap._personMessage = typeof message === 'string' ? message : null;
}

/**
 * Is a plan approved for this turn: approved now, or earlier and kept with the conversation?
 * @param {boolean} isApproval
 * @param {{ approvedPlan?: unknown }|null|undefined} priorSnapshot
 */
const planIsApproved = (isApproval, priorSnapshot) => isApproval || !!priorSnapshot?.approvedPlan;

module.exports = { readTurnRequest, loadDraftWrap, loadTurnDataModel, attachCrossTurnState, planIsApproved };
